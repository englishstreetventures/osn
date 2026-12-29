import { describe, it, expect } from "bun:test";

import { Cause, Effect, Exit, Option } from "effect";

import { MAX_CELL_LENGTH, MAX_EVENTS } from "../../src/schemas/import";
import {
  parseEventsCsv,
  parseGuestsCsv,
  parseCsv,
  parseCsvBounded,
  FormulaInjectionDetected,
  MissingRequiredColumn,
  UnmatchedEventColumn,
  MalformedSpreadsheet,
} from "../../src/services/spreadsheet";
import { translateWithJoy } from "../../src/services/withjoy";

const EVENTS_HEADER =
  "Event Name,Start,End,Timezone,Location,Address,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL";

describe("parseCsv (RFC 4180)", () => {
  it("parses a simple two-column CSV", () => {
    expect(parseCsv("a,b\n1,2\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("treats CRLF the same as LF", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("preserves quoted cells containing commas", () => {
    expect(parseCsv('a,b\n"hello, world",2')).toEqual([
      ["a", "b"],
      ["hello, world", "2"],
    ]);
  });

  it("decodes escaped double-quotes inside quoted cells", () => {
    expect(parseCsv('a\n"she said ""hi"""')).toEqual([["a"], [`she said "hi"`]]);
  });

  it("supports multi-line cells", () => {
    expect(parseCsv('a,b\n"line\nbreak",2')).toEqual([
      ["a", "b"],
      ["line\nbreak", "2"],
    ]);
  });

  it("preserves a trailing empty cell after a comma", () => {
    expect(parseCsv("a,b,c\n1,2,\n")).toEqual([
      ["a", "b", "c"],
      ["1", "2", ""],
    ]);
  });
});

describe("parseEventsCsv", () => {
  it("parses a happy-path events sheet with a single row", async () => {
    const csv = [
      EVENTS_HEADER,
      "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,12 Banksia Lane,Bright colours,Marigold:oklch(76% 0.15 75)|Fuchsia:oklch(54% 0.21 352),https://pinterest.com/x,https://maps.google.com/?q=home",
    ].join("\n");

    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events).toHaveLength(1);
    const ev = events[0]!;
    expect(ev.name).toBe("Mehndi");
    expect(ev.startAt).toBe("2026-09-18T16:00:00+10:00");
    expect(ev.timezone).toBe("Australia/Sydney");
    expect(ev.address).toBe("12 Banksia Lane");
    expect(ev.dressCodePalette).toEqual([
      { name: "Marigold", color: "oklch(76% 0.15 75)" },
      { name: "Fuchsia", color: "oklch(54% 0.21 352)" },
    ]);
    expect(ev.pinterestUrl).toBe("https://pinterest.com/x");
    expect(ev.sortOrder).toBe(0);
  });

  it("supports an empty Dress Code Palette cell", async () => {
    const csv = [
      EVENTS_HEADER,
      "Wedding,2026-09-20T16:00:00+10:00,2026-09-20T18:00:00+10:00,Australia/Sydney,Garden,,,,,",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events[0]!.dressCodePalette).toEqual([]);
    expect(events[0]!.address).toBeNull();
  });

  it("fails when a required column is missing", async () => {
    const csv = "Event Name,End,Timezone\nMehndi,x,y";
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
    expect(error).toBeInstanceOf(MissingRequiredColumn);
    expect((error as MissingRequiredColumn).column).toBe("Start");
  });

  it("leaves description and venueName out when the sheet has neither column", async () => {
    const csv = [
      "Event Name,Start,End,Timezone",
      "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events).toHaveLength(1);
    expect(events[0]).not.toHaveProperty("description");
    expect(events[0]).not.toHaveProperty("venueName");
    expect(events[0]!.endAt).toBe("2026-09-18T22:00:00+10:00");
  });

  it("reads a blank Description cell as '' and a blank or whitespace Location cell as null", async () => {
    const csv = [
      `${EVENTS_HEADER},Description`,
      "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,,,,,,,",
      "Sangeet,2026-09-19T16:00:00+10:00,2026-09-19T22:00:00+10:00,Australia/Sydney,   ,,,,,,  ",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events).toHaveLength(2);
    for (const event of events) {
      expect(event.venueName).toBeNull();
      expect(event.description).toBe("");
    }
  });

  it("reads a row that stops short of the Location and Description columns as blank", async () => {
    const csv = [
      "Event Name,Start,Timezone,Location,Description",
      "Mehndi,2026-09-18T16:00,Australia/Sydney",
    ].join("\n");
    const [event] = await Effect.runPromise(parseEventsCsv(csv));
    expect(event).toMatchObject({ venueName: null, description: "" });
  });

  it("parses a Location cell into venueName and leaves a blank Address null", async () => {
    const csv = [
      `${EVENTS_HEADER},Description`,
      'Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,,,,,,"Henna from 4.\nDinner at 7, music after."',
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events[0]!.venueName).toBe("Home");
    expect(events[0]!.address).toBeNull();
    expect(events[0]!.description).toBe("Henna from 4.\nDinner at 7, music after.");
  });

  for (const bad of ["1st Nov 2026", "TBD", "18/09/2026 4pm"]) {
    it(`rejects a non-ISO Start cell (${JSON.stringify(bad)})`, async () => {
      const csv = [EVENTS_HEADER, `Mehndi,${bad},,Australia/Sydney,Home,,,,,`].join("\n");
      const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
      expect(error).toBeInstanceOf(MalformedSpreadsheet);
      expect((error as MalformedSpreadsheet).reason).toBe("Start must be an ISO-8601 timestamp");
      expect((error as MalformedSpreadsheet).atRow).toBe(2);
    });
  }

  it("rejects a non-blank, non-ISO End cell (blank stays legal)", async () => {
    const csv = [
      EVENTS_HEADER,
      "Mehndi,2026-09-18T16:00:00+10:00,late,Australia/Sydney,Home,,,,,",
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect((error as MalformedSpreadsheet).reason).toBe("End must be an ISO-8601 timestamp");
  });

  it("accepts a bare wall clock (the template's shape) and stamps the zone's offset", async () => {
    const csv = [
      EVENTS_HEADER,
      "Mehndi,2026-11-14T15:00,2026-11-14T22:00,Australia/Sydney,Home,,,,,",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events[0]!.startAt).toBe("2026-11-14T15:00:00+11:00");
    expect(events[0]!.endAt).toBe("2026-11-14T22:00:00+11:00");
  });

  it("derives the offset per DATE, so one zone's summer and winter events differ", async () => {
    const csv = [
      EVENTS_HEADER,
      "Mehndi,2026-11-14T15:00,,Australia/Sydney,Home,,,,,",
      "Anniversary,2027-07-14T15:00,,Australia/Sydney,Home,,,,,",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events[0]!.startAt).toBe("2026-11-14T15:00:00+11:00");
    expect(events[1]!.startAt).toBe("2027-07-14T15:00:00+10:00");
  });

  it("ignores an offset left in the cell — the Timezone column is authoritative", async () => {
    const csv = [
      EVENTS_HEADER,
      "Mehndi,2026-11-14T15:00:00+10:00,,Australia/Sydney,Home,,,,,",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events[0]!.startAt).toBe("2026-11-14T15:00:00+11:00");
  });

  it("reads an uploaded hour the clocks repeat as its first pass, whatever offset was typed", async () => {
    const csv = [
      EVENTS_HEADER,
      "Afterparty,2027-04-04T02:30:00+10:00,2027-04-04T02:45:00+10:00,Australia/Sydney,Home,,,,,",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events[0]!.startAt).toBe("2027-04-04T02:30:00+11:00");
    expect(events[0]!.endAt).toBe("2027-04-04T02:45:00+11:00");
  });

  it("keeps seconds when a cell gives them (a full-fidelity round trip is stable)", async () => {
    const csv = [EVENTS_HEADER, "Mehndi,2026-11-14T15:00:30,,Australia/Sydney,Home,,,,,"].join(
      "\n",
    );
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events[0]!.startAt).toBe("2026-11-14T15:00:30+11:00");
  });

  for (const bad of ["AEST", "Sydney", "Australia/Nowhere", "UTC+11"]) {
    it(`rejects a Timezone that isn't a real IANA zone (${JSON.stringify(bad)})`, async () => {
      const csv = [EVENTS_HEADER, `Mehndi,2026-11-14T15:00,,${bad},Home,,,,,`].join("\n");
      const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
      expect(error).toBeInstanceOf(MalformedSpreadsheet);
      expect((error as MalformedSpreadsheet).reason).toBe("Timezone must be an IANA timezone name");
      expect((error as MalformedSpreadsheet).atRow).toBe(2);
    });
  }

  it("rejects an event row with an empty Start cell (start is required)", async () => {
    const csv = [
      EVENTS_HEADER,
      "Mehndi,,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,,,,,",
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect((error as MalformedSpreadsheet).reason).toBe("Start is required");
  });

  for (const marker of ["=", "+", "-", "@"]) {
    it(`rejects formula injection prefix '${marker}' in events sheet`, async () => {
      const csv = [
        EVENTS_HEADER,
        `${marker}cmd|',2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,,,,,,`,
      ].join("\n");
      const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
      expect(error).toBeInstanceOf(FormulaInjectionDetected);
      const fi = error as FormulaInjectionDetected;
      expect(fi.row).toBe(2);
      expect(fi.column).toBe(1);
      expect(fi.snippet.length).toBeLessThanOrEqual(10);
      expect(fi.snippet.startsWith(marker)).toBe(true);
    });
  }

  it("ignores fully blank trailing rows", async () => {
    const csv = [
      EVENTS_HEADER,
      "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,,,,,",
      ",,,,,,,,,",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events).toHaveLength(1);
  });

  it(`refuses a schedule of more than ${MAX_EVENTS} events, naming the first row over`, async () => {
    const row = (i: number) => `Event ${i},2026-09-18T16:00,,Australia/Sydney,,,,,,`;
    const atCap = [EVENTS_HEADER, ...Array.from({ length: MAX_EVENTS }, (_, i) => row(i))];
    expect(await Effect.runPromise(parseEventsCsv(atCap.join("\n")))).toHaveLength(MAX_EVENTS);

    const error = await Effect.runPromise(
      Effect.flip(parseEventsCsv([...atCap, row(MAX_EVENTS)].join("\n"))),
    );
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect(error).toMatchObject({
      reason: "too many events",
      atRow: MAX_EVENTS + 2,
      sheet: "events",
    });
  });

  for (const [label, value] of [
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,<script>alert(1)</script>"],
    ["non-URL", "not a url at all"],
  ] as const) {
    it(`rejects ${label} Pinterest URL`, async () => {
      const csv = [
        EVENTS_HEADER,
        `Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,,,,${value},`,
      ].join("\n");
      const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
      expect(error).toBeInstanceOf(MalformedSpreadsheet);
      expect((error as MalformedSpreadsheet).reason).toBe("Pinterest URL must be an http(s) URL");
    });

    it(`rejects ${label} Maps URL`, async () => {
      const csv = [
        EVENTS_HEADER,
        `Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,,,,,${value}`,
      ].join("\n");
      const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
      expect(error).toBeInstanceOf(MalformedSpreadsheet);
      expect((error as MalformedSpreadsheet).reason).toBe("Maps URL must be an http(s) URL");
    });
  }

  it("round-trips the guests starter template", async () => {
    const template =
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Guest Email,Ceremony,Reception\r\nfam-001,Nguyen,An,Nguyen,,,x,x\r\nfam-001,Nguyen,Binh,Nguyen,,,x,\r\nfam-002,Okafor,Chidi,Okafor,Chi,,,yes";
    const families = await Effect.runPromise(
      parseGuestsCsv(template, [{ name: "Ceremony" }, { name: "Reception" }]),
    );
    expect(families.map((f) => f.guests.map((g) => [g.firstName, g.nickname, g.email]))).toEqual([
      [
        ["An", null, null],
        ["Binh", null, null],
      ],
      [["Chidi", "Chi", null]],
    ]);
  });

  it("refuses a row whose only guest cell is an address", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Email",
      "3,Newfamily,,,ada@example.test",
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseGuestsCsv(csv, [])));
    expect((error as MalformedSpreadsheet).reason).toBe("Guest First Name is required");
  });

  it("reads a Guest Email cell of spaces, or one the row leaves out, as blank", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Email",
      "3,Newfamily,Ada,Newfamily,   ",
      "3,Newfamily,Bo,Newfamily",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, []));
    expect(families[0]!.guests.map((g) => [g.firstName, g.email])).toEqual([
      ["Ada", null],
      ["Bo", null],
    ]);
  });

  it("round-trips the organiser starter template (header parity + blank-End example)", async () => {
    const template = [
      "Event Name,Start,Timezone,End,Location,Address,City,Country,Description,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL,Run of Show,Getting There,Children,Plus-Ones,Guest Policy Note",
      'Ceremony,2026-11-14T15:00,Australia/Sydney,2026-11-14T16:00,St Mary\'s Cathedral,"St Marys Rd, Sydney NSW 2000, Australia",Sydney,Australia,The service begins at 3 pm sharp. Please be seated by 2:45.,Formal — suits and cocktail dresses,Blush:#f4c2c2|Sage:#b2ac88,https://pinterest.com/example/ceremony,https://maps.google.com/?q=St+Marys+Cathedral+Sydney,"15:00 Processional\n15:20 Vows\n15:45 Signing of the register",Street parking on St Marys Rd. St James station is a five-minute walk.,Children welcome,By invitation,',
      'Reception,2026-11-14T18:00,Australia/Sydney,,The Grounds of Alexandria,"7A/2 Huntley St, Alexandria NSW 2015, Australia",Sydney,Australia,"Dinner, speeches and dancing until late.",Black tie,Midnight:#191970|Gold:#d4af37,https://pinterest.com/example/reception,https://maps.google.com/?q=The+Grounds+of+Alexandria,"18:00 Canapés\n19:30 Dinner\n21:00 Speeches\n00:30 Carriages",,Adults only,,Babes in arms are welcome.',
    ].join("\r\n");
    const events = await Effect.runPromise(parseEventsCsv(template));
    expect(events).toHaveLength(2);
    expect(events[0]!.endAt).toBe("2026-11-14T16:00:00+11:00");
    expect(events[1]!.endAt).toBe("");
    expect(events[0]!.venueName).toBe("St Mary's Cathedral");
    expect(events[1]!.venueName).toBe("The Grounds of Alexandria");
    expect(events[0]!.address).toBe("St Marys Rd, Sydney NSW 2000, Australia");
    expect(events.map((event) => event.place)).toEqual([
      { city: "Sydney", country: "AU" },
      { city: "Sydney", country: "AU" },
    ]);
    expect(events[1]!.description).toBe("Dinner, speeches and dancing until late.");
    expect(events[0]!.runOfShow).toHaveLength(3);
    expect(events[1]!.runOfShow?.at(-1)).toEqual({ time: "00:30", label: "Carriages" });
    expect(events[0]!).toMatchObject({
      childrenPolicy: "children_welcome",
      plusOnePolicy: "by_invitation",
    });
    expect(events[1]!).toMatchObject({
      childrenPolicy: "adults_only",
      plusOnePolicy: null,
      gettingThere: null,
      guestPolicyNote: "Babes in arms are welcome.",
    });
  });

  it("accepts http and https URLs", async () => {
    const csv = [
      EVENTS_HEADER,
      "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,,,,http://pin.example/x,https://maps.example/q",
    ].join("\n");
    const events = await Effect.runPromise(parseEventsCsv(csv));
    expect(events[0]!.pinterestUrl).toBe("http://pin.example/x");
    expect(events[0]!.mapsUrl).toBe("https://maps.example/q");
  });
});

describe("parseGuestsCsv", () => {
  const events = [
    {
      name: "Mehndi",
      startAt: "x",
      endAt: "x",
      timezone: "x",
      address: null,
      dressCodeDescription: null,
      dressCodePalette: [],
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
    },
    {
      name: "Wedding Ceremony",
      startAt: "x",
      endAt: "x",
      timezone: "x",
      address: null,
      dressCodeDescription: null,
      dressCodePalette: [],
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 1,
    },
  ];

  it("parses families and guests with truthy event toggles", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Wedding Ceremony",
      "1,Testfamily,Ada,Testfamily,TRUE,yes",
      "1,Testfamily,Fenn,Testfamily,1,x",
      "2,Sampleton,Bo,Sampleton,FALSE,TRUE",
    ].join("\n");

    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect(families).toHaveLength(2);
    expect(families[0]!.familyName).toBe("Testfamily");
    expect(families[0]!.guests).toHaveLength(2);
    expect([...families[0]!.guests[0]!.eventNames].toSorted()).toEqual(
      ["Mehndi", "Wedding Ceremony"].toSorted(),
    );
    expect([...families[0]!.guests[1]!.eventNames].toSorted()).toEqual(
      ["Mehndi", "Wedding Ceremony"].toSorted(),
    );
    expect(families[1]!.guests[0]!.eventNames).toEqual(["Wedding Ceremony"]);
    expect(families[0]!.guests[0]!.nickname).toBeNull();
    expect(families[1]!.guests[0]!.nickname).toBeNull();
  });

  it("reads the optional Guest Nickname column (blank ⇒ null)", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Mehndi,Wedding Ceremony",
      "1,Okafor,Chidi,Okafor,Chi,yes,yes",
      "2,Testfamily,Ada,Testfamily,,yes,yes",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect(families[0]!.guests[0]!.nickname).toBe("Chi");
    expect(families[1]!.guests[0]!.nickname).toBeNull();
    expect(families[0]!.guests[0]!.eventNames).not.toContain("Guest Nickname");
  });

  it("matches event columns case+whitespace-insensitively", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,  mehndi  ,WEDDING CEREMONY",
      "1,Testfamily,Ada,Testfamily,yes,yes",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect([...families[0]!.guests[0]!.eventNames].toSorted()).toEqual(
      ["Mehndi", "Wedding Ceremony"].toSorted(),
    );
  });

  for (const marker of ["=", "+", "-", "@"]) {
    it(`rejects formula injection prefix '${marker}' in guests sheet`, async () => {
      const csv = [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Wedding Ceremony",
        `1,Testfamily,${marker}HACK,Testfamily,yes,yes`,
      ].join("\n");
      const error = await Effect.runPromise(Effect.flip(parseGuestsCsv(csv, events)));
      expect(error).toBeInstanceOf(FormulaInjectionDetected);
    });
  }

  it("fails when a required column is missing", async () => {
    const csv = ["Family ID,Guest First Name,Guest Last Name,Mehndi", "1,Ada,Testfamily,yes"].join(
      "\n",
    );
    const error = await Effect.runPromise(Effect.flip(parseGuestsCsv(csv, events)));
    expect(error).toBeInstanceOf(MissingRequiredColumn);
  });

  it("groups multi-row families together", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Wedding Ceremony",
      "1,Testfamily,Ada,Testfamily,yes,yes",
      "2,Sampleton,Bo,Sampleton,no,yes",
      "1,Testfamily,Fenn,Testfamily,yes,no",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect(families).toHaveLength(2);
    const sharma = families.find((f) => f.familyName === "Testfamily")!;
    expect(sharma.guests).toHaveLength(2);
  });

  it("handles CRLF line endings", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Wedding Ceremony",
      "1,Testfamily,Ada,Testfamily,yes,yes",
    ].join("\r\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect(families).toHaveLength(1);
  });

  it("handles quoted cells with commas in family/guest names", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Wedding Ceremony",
      `1,"Smith, Jr.",John,"O""Connor",yes,yes`,
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect(families[0]!.familyName).toBe("Smith, Jr.");
    expect(families[0]!.guests[0]!.lastName).toBe(`O"Connor`);
  });
});

describe("fidelity columns (honoured, not just ignored)", () => {
  const events = [
    {
      name: "Mehndi",
      startAt: "x",
      endAt: "x",
      timezone: "x",
      address: null,
      dressCodeDescription: null,
      dressCodePalette: [],
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
    },
    {
      name: "Wedding Ceremony",
      startAt: "x",
      endAt: "x",
      timezone: "x",
      address: null,
      dressCodeDescription: null,
      dressCodePalette: [],
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 1,
    },
  ];

  it("honours the Event ID column into ParsedEvent.id (absent ⇒ id is undefined)", async () => {
    const withId = [
      "Event Name,Start,Timezone,Event ID",
      "Mehndi,2026-09-18T16:00:00+10:00,Australia/Sydney,evt_abc",
    ].join("\n");
    const [ev] = await Effect.runPromise(parseEventsCsv(withId));
    expect(ev!.id).toBe("evt_abc");

    const noId = [
      "Event Name,Start,Timezone",
      "Mehndi,2026-09-18T16:00:00+10:00,Australia/Sydney",
    ].join("\n");
    const [ev2] = await Effect.runPromise(parseEventsCsv(noId));
    expect(ev2!.id).toBeUndefined();
  });

  it("a blank Event ID cell leaves the event id-less (manually-added row)", async () => {
    const csv = [
      "Event Name,Start,Timezone,Event ID",
      "Mehndi,2026-09-18T16:00:00+10:00,Australia/Sydney,",
    ].join("\n");
    const [ev] = await Effect.runPromise(parseEventsCsv(csv));
    expect(ev!.id).toBeUndefined();
  });

  it("honours Guest ID + Family Code + internal Family ID at full fidelity", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Wedding Ceremony,Family Code,Guest ID",
      "fam_internal,Testfamily,Ada,Testfamily,yes,yes,SUNSET-4210,gst_ada",
      "fam_internal,Testfamily,Bo,Testfamily,no,yes,SUNSET-4210,gst_bo",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect(families).toHaveLength(1);
    expect(families[0]!.id).toBe("fam_internal");
    expect(families[0]!.publicId).toBe("SUNSET-4210");
    expect(families[0]!.guests[0]!.id).toBe("gst_ada");
    expect(families[0]!.guests[1]!.id).toBe("gst_bo");
    expect(families[0]!.guests[0]!.eventNames).not.toContain("Family Code");
    expect(families[0]!.guests[0]!.eventNames).not.toContain("Guest ID");
  });

  it("does NOT honour a neutral fam-NNN Family ID absent a Family Code column (standard export)", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
      "fam-001,Testfamily,Ada,Testfamily,yes",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect(families[0]!.id).toBeUndefined();
    expect(families[0]!.publicId).toBeUndefined();
  });

  it("a lone Guest ID cell is still honoured even if Family Code is absent", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Guest ID",
      "1,Testfamily,Ada,Testfamily,yes,gst_ada",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events));
    expect(families[0]!.guests[0]!.id).toBe("gst_ada");
    expect(families[0]!.id).toBeUndefined();
  });

  it("keeps a lone 'Guest ID' column as an event attendance column when an event is so named", async () => {
    const collidingEvents = [
      { ...events[0]!, name: "Guest ID" },
      { ...events[1]!, name: "Wedding Ceremony" },
    ];
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest ID,Wedding Ceremony",
      "1,Testfamily,Ada,Testfamily,yes,yes",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, collidingEvents));
    expect([...families[0]!.guests[0]!.eventNames].toSorted()).toEqual(
      ["Guest ID", "Wedding Ceremony"].toSorted(),
    );
    expect(families[0]!.guests[0]!.id).toBeUndefined();
  });

  it("treats only the LAST 'Guest ID' occurrence as metadata when the name also collides", async () => {
    const collidingEvents = [
      { ...events[0]!, name: "Guest ID" },
      { ...events[1]!, name: "Wedding Ceremony" },
    ];
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest ID,Wedding Ceremony,Guest ID",
      "1,Testfamily,Ada,Testfamily,yes,yes,gst_ada",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, collidingEvents));
    expect([...families[0]!.guests[0]!.eventNames].toSorted()).toEqual(
      ["Guest ID", "Wedding Ceremony"].toSorted(),
    );
    expect(families[0]!.guests[0]!.id).toBe("gst_ada");
  });
});

describe("parseGuestsCsv — { snapshot: true } (checkpoint before-image)", () => {
  const events = [{ name: "Mehndi" }, { name: "Wedding Ceremony" }];
  const HEADER =
    "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Mehndi,Wedding Ceremony,Family Code,Guest ID";

  it("reads a household-only row as a household with no guests", async () => {
    const csv = [
      HEADER,
      "fam_empty,Emptyhouse,,,,,,EMPTY-0001,",
      "fam_ada,Testfamily,Ada,Testfamily,,x,,SUNSET-4210,gst_ada",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events, { snapshot: true }));
    expect(families).toHaveLength(2);
    expect(families[0]).toEqual({
      id: "fam_empty",
      publicId: "EMPTY-0001",
      familyName: "Emptyhouse",
      guests: [],
    });
    expect(families[1]!.guests.map((g) => g.id)).toEqual(["gst_ada"]);
  });

  it("keeps two same-named households apart by Family ID, in either row order", async () => {
    const empty = "fam_empty,Smith,,,,,,EMPTY-0001,";
    const full = "fam_full,smith,Ada,Smith,,x,x,FULL-0002,gst_ada";
    for (const rows of [
      [empty, full],
      [full, empty],
    ]) {
      const families = await Effect.runPromise(
        parseGuestsCsv([HEADER, ...rows].join("\n"), events, { snapshot: true }),
      );
      const byId = new Map(families.map((f) => [f.id, f]));
      expect(families).toHaveLength(2);
      expect(byId.get("fam_empty")!.guests).toHaveLength(0);
      expect(byId.get("fam_empty")!.publicId).toBe("EMPTY-0001");
      expect(byId.get("fam_full")!.guests.map((g) => g.id)).toEqual(["gst_ada"]);
      expect(byId.get("fam_full")!.publicId).toBe("FULL-0002");
    }
  });

  it("keeps a guest whose stored first name is blank, because the row carries a Guest ID", async () => {
    const csv = [HEADER, "fam_a,Testfamily,,Testfamily,,x,,SUNSET-4210,gst_blank"].join("\n");
    const [family] = await Effect.runPromise(parseGuestsCsv(csv, events, { snapshot: true }));
    expect(family!.guests).toEqual([
      {
        id: "gst_blank",
        firstName: "",
        lastName: "Testfamily",
        nickname: null,
        eventNames: ["Mehndi"],
      },
    ]);
  });

  it("still refuses a row with guest cells but no first name and no Guest ID", async () => {
    const csv = [HEADER, "fam_a,Testfamily,,Testfamily,,x,,SUNSET-4210,"].join("\n");
    const error = await Effect.runPromise(
      Effect.flip(parseGuestsCsv(csv, events, { snapshot: true })),
    );
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect((error as MalformedSpreadsheet).reason).toBe("Guest First Name is required");
  });

  it("does not apply the upload size cap to our own cells", async () => {
    const long = "a".repeat(10_050);
    const csv = [HEADER, `fam_a,${long},Ada,Testfamily,,x,,SUNSET-4210,gst_ada`].join("\n");
    const [family] = await Effect.runPromise(parseGuestsCsv(csv, events, { snapshot: true }));
    expect(family!.familyName).toBe(long);
  });

  it("an upload (no option) still refuses a household-only row and the size cap", async () => {
    const householdOnly = [HEADER, "fam_empty,Emptyhouse,,,,,,EMPTY-0001,"].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseGuestsCsv(householdOnly, events)));
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect((error as MalformedSpreadsheet).reason).toBe("Guest First Name is required");

    const tooLong = [HEADER, `fam_a,${"a".repeat(10_050)},Ada,T,,x,,S-1,gst_ada`].join("\n");
    const capped = await Effect.runPromise(Effect.flip(parseGuestsCsv(tooLong, events)));
    expect((capped as MalformedSpreadsheet).reason).toBe("cell too large");
  });
});

describe("UTF-8 BOM tolerance", () => {
  const BOM = "\uFEFF";

  it("accepts an events sheet saved with a BOM", async () => {
    const csv = [EVENTS_HEADER, "Mehndi,2026-09-18T16:00:00+10:00,,Australia/Sydney,,,,,,"].join(
      "\n",
    );
    const events = await Effect.runPromise(parseEventsCsv(BOM + csv));
    expect(events).toHaveLength(1);
    expect(events[0]!.name).toBe("Mehndi");
  });

  it("accepts a guests sheet saved with a BOM", async () => {
    const events = await Effect.runPromise(
      parseEventsCsv(
        [EVENTS_HEADER, "Mehndi,2026-09-18T16:00:00+10:00,,Australia/Sydney,,,,,,"].join("\n"),
      ),
    );
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
      "1,Testfamily,Ada,Testfamily,yes",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(BOM + csv, events));
    expect(families).toHaveLength(1);
    expect(families[0]!.familyName).toBe("Testfamily");
  });

  it("strips the BOM rather than folding it into the first cell", () => {
    expect(parseCsv(BOM + "a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

function failureOf<E>(exit: Exit.Exit<unknown, E>): E {
  if (!Exit.isFailure(exit)) throw new Error("expected the effect to fail");
  return Option.getOrThrow(Cause.findErrorOption(exit.cause));
}

describe("parse errors carry their sheet", () => {
  it("stamps sheet='events' on an events-sheet rejection", async () => {
    const exit = await Effect.runPromiseExit(parseEventsCsv("Event Name,Start\nx,not-a-date"));
    expect(exit._tag).toBe("Failure");
    const err = failureOf(exit) as MissingRequiredColumn;
    expect(err.sheet).toBe("events");
  });

  it("stamps sheet='guests' on a guests-sheet rejection", async () => {
    const exit = await Effect.runPromiseExit(parseGuestsCsv("Family Name\nSmith", []));
    expect(exit._tag).toBe("Failure");
    const err = failureOf(exit) as MissingRequiredColumn;
    expect(err.sheet).toBe("guests");
  });

  it("preserves column + sheet through the UnmatchedEventColumn remap", async () => {
    const events = await Effect.runPromise(
      parseEventsCsv(
        [EVENTS_HEADER, "Mehndi,2026-09-18T16:00:00+10:00,,Australia/Sydney,,,,,,"].join("\n"),
      ),
    );
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Sangeet",
      "1,Testfamily,Ada,Testfamily,yes",
    ].join("\n");
    const exit = await Effect.runPromiseExit(parseGuestsCsv(csv, events));
    expect(exit._tag).toBe("Failure");
    const err = failureOf(exit) as UnmatchedEventColumn;
    expect(err.column).toBe("Sangeet");
    expect(err.sheet).toBe("guests");
  });

  it("preserves row + column + snippet through the FormulaInjectionDetected remap", async () => {
    const csv = [EVENTS_HEADER, "=SUM(A1),2026-09-18T16:00:00+10:00,,Australia/Sydney,,,,,,"].join(
      "\n",
    );
    const exit = await Effect.runPromiseExit(parseEventsCsv(csv));
    expect(exit._tag).toBe("Failure");
    const err = failureOf(exit) as FormulaInjectionDetected;
    expect(err.row).toBe(2);
    expect(err.column).toBe(1);
    expect(err.snippet).toContain("=SUM");
    expect(err.sheet).toBe("events");
  });

  it("leaves the coordinates ABSENT on a whole-file failure (no Error.column bleed)", async () => {
    const exit = await Effect.runPromiseExit(parseEventsCsv(""));
    expect(exit._tag).toBe("Failure");
    const err = failureOf(exit) as MalformedSpreadsheet;
    expect(err.reason).toBe("empty events sheet");
    expect(err.atRow).toBeUndefined();
    expect(err.atColumn).toBeUndefined();
  });

  it("keeps row + column coordinates alongside the sheet", async () => {
    const csv = [EVENTS_HEADER, "Mehndi,14/11/2026 15:00,,Australia/Sydney,,,,,,"].join("\n");
    const exit = await Effect.runPromiseExit(parseEventsCsv(csv));
    expect(exit._tag).toBe("Failure");
    const err = failureOf(exit) as MalformedSpreadsheet;
    expect(err.reason).toBe("Start must be an ISO-8601 timestamp");
    expect(err.atRow).toBe(2);
    expect(err.atColumn).toBe(2);
    expect(err.sheet).toBe("events");
  });
});

describe("formula-injection trim-resilience", () => {
  it("rejects ' =SUM(A1:A2)' (leading whitespace bypass) on the events sheet", async () => {
    const csv = [
      EVENTS_HEADER,
      ` =SUM(A1:A2),2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,,,,,,`,
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
    expect(error).toBeInstanceOf(FormulaInjectionDetected);
    const fi = error as FormulaInjectionDetected;
    expect(fi.snippet.startsWith("=")).toBe(true);
  });
});

describe("CSV input caps", () => {
  const EV_HEADER = EVENTS_HEADER;

  it("rejects more than 5000 rows (MalformedSpreadsheet: too many rows)", async () => {
    const dataRows: string[] = [];
    for (let i = 0; i < 5001; i += 1) {
      dataRows.push(
        `Event${i},2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,,,,,,`,
      );
    }
    const csv = [EV_HEADER, ...dataRows].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect((error as MalformedSpreadsheet).reason).toBe("too many rows");
  });

  it("rejects a single cell longer than 10_000 chars (MalformedSpreadsheet: cell too large)", async () => {
    const huge = "x".repeat(10_001);
    const csv = [
      EV_HEADER,
      `Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,${huge},,,,,`,
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect((error as MalformedSpreadsheet).reason).toBe("cell too large");
  });

  it("takes a raw cell of exactly twice MAX_CELL_LENGTH before any terminator, and refuses one more", () => {
    const atCap = "x".repeat(2 * MAX_CELL_LENGTH);
    for (const end of [",", "\r\n", "\n", ""]) {
      expect({ end, ok: parseCsvBounded(`${atCap}${end}`).ok }).toEqual({ end, ok: true });
    }
    expect(parseCsvBounded(`${atCap}x`)).toEqual({ ok: false, reason: "cell too large" });
  });

  it("rejects an unterminated quoted cell at EOF", async () => {
    const csv = [
      EV_HEADER,
      `"Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,,,,,,`,
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect((error as MalformedSpreadsheet).reason).toBe("unterminated quoted cell");
  });
});

describe("parseGuestsCsv — { snapshot: true } provenance and formula characters", () => {
  const events = [{ name: "Mehndi" }];
  const HEADER =
    "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Mehndi,Family Code,Guest ID,Family Source,Guest Source";

  it("reads Family Source and Guest Source, and reads = + - @ values as stored", async () => {
    const csv = [
      HEADER,
      "fam_a,-Testfamily,Ada,+Testfamily,@ada,x,SUNSET-4210,gst_ada,manual,import",
      "fam_b,Emptyhouse,,,,,EMPTY-0001,,import,",
    ].join("\n");
    const families = await Effect.runPromise(parseGuestsCsv(csv, events, { snapshot: true }));
    expect(families[0]!.familyName).toBe("-Testfamily");
    expect(families[0]!.source).toBe("manual");
    expect(families[0]!.guests[0]!.lastName).toBe("+Testfamily");
    expect(families[0]!.guests[0]!.nickname).toBe("@ada");
    expect(families[0]!.guests[0]!.source).toBe("import");
    expect(families[1]!.source).toBe("import");
  });

  it("leaves a source it does not recognise unset", async () => {
    const csv = [HEADER, "fam_a,Testfamily,Ada,Testfamily,,x,SUNSET-4210,gst_ada,robot,"].join(
      "\n",
    );
    const [family] = await Effect.runPromise(parseGuestsCsv(csv, events, { snapshot: true }));
    expect(family!.source).toBeUndefined();
    expect(family!.guests[0]!.source).toBeUndefined();
  });

  it("an event named Family Source keeps its attendance column when the provenance column follows it", async () => {
    const withEvent = [{ name: "Mehndi" }, { name: "Family Source" }];
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Mehndi,Family Source,Family Code,Guest ID,Family Source,Guest Source",
      "fam_a,Testfamily,Ada,Testfamily,,x,x,SUNSET-4210,gst_ada,manual,manual",
    ].join("\n");
    const [family] = await Effect.runPromise(parseGuestsCsv(csv, withEvent, { snapshot: true }));
    expect(family!.guests[0]!.eventNames).toEqual(["Mehndi", "Family Source"]);
    expect(family!.source).toBe("manual");
  });

  it("an older snapshot's lone Family Source column is the event's attendance", async () => {
    const withEvent = [{ name: "Mehndi" }, { name: "Family Source" }];
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Mehndi,Family Source,Family Code,Guest ID",
      "fam_a,Testfamily,Ada,Testfamily,,,x,SUNSET-4210,gst_ada",
    ].join("\n");
    const [family] = await Effect.runPromise(parseGuestsCsv(csv, withEvent, { snapshot: true }));
    expect(family!.guests[0]!.eventNames).toEqual(["Family Source"]);
    expect(family!.source).toBeUndefined();
  });

  it("an upload still refuses a Family Source column that names no event", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Family Source",
      "1,Testfamily,Ada,Testfamily,x,manual",
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseGuestsCsv(csv, events)));
    expect(error).toBeInstanceOf(UnmatchedEventColumn);
  });

  it("an upload still refuses a value that starts with a formula character", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
      "1,-Testfamily,Ada,Testfamily,x",
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseGuestsCsv(csv, events)));
    expect(error).toBeInstanceOf(FormulaInjectionDetected);
  });
});

describe("parseEventsCsv — { snapshot: true } (checkpoint before-image)", () => {
  const HEADER = "Event Name,Start,Timezone,End,Address,Pinterest URL,Event ID";

  it("keeps a stored value whose zone does not resolve, offset and all", async () => {
    const csv = [
      HEADER,
      "Mehndi,2026-09-18T16:00:00+10:00,UTC+10,2026-09-18T22:00:00+10:00,-12 Smith Street,,evt_1",
    ].join("\n");
    const [event] = await Effect.runPromise(parseEventsCsv(csv, { snapshot: true }));
    expect(event).toMatchObject({
      id: "evt_1",
      startAt: "2026-09-18T16:00:00+10:00",
      endAt: "2026-09-18T22:00:00+10:00",
      timezone: "UTC+10",
      address: "-12 Smith Street",
    });
  });

  it("keeps a stored value's leading quote", async () => {
    const csv = [
      HEADER,
      "'=Stored,2026-09-18T16:00:00+10:00,UTC+10,,'-12 Smith Street,,evt_1",
    ].join("\n");
    const [event] = await Effect.runPromise(parseEventsCsv(csv, { snapshot: true }));
    expect(event!.name).toBe("'=Stored");
    expect(event!.address).toBe("'-12 Smith Street");
  });

  it("restores Description and Location when the before-image carries them, and only then", async () => {
    const withColumns = [
      "Event Name,Start,Timezone,Location,Address,Description,Event ID",
      'Mehndi,2026-11-14T15:00:00+11:00,Australia/Sydney,The Glasshouse,,"- henna\n- dinner",evt_1',
      "Sangeet,2026-11-15T15:00:00+11:00,Australia/Sydney,,,,evt_2",
    ].join("\n");
    const [mehndi, sangeet] = await Effect.runPromise(
      parseEventsCsv(withColumns, { snapshot: true }),
    );
    expect(mehndi).toMatchObject({ venueName: "The Glasshouse", description: "- henna\n- dinner" });
    expect(sangeet).toMatchObject({ venueName: null, description: "" });

    const [older] = await Effect.runPromise(
      parseEventsCsv(
        [HEADER, "Mehndi,2026-11-14T15:00:00+11:00,Australia/Sydney,,,,evt_1"].join("\n"),
        {
          snapshot: true,
        },
      ),
    );
    expect(older).not.toHaveProperty("description");
    expect(older).not.toHaveProperty("venueName");
  });

  it("keeps the pass of a repeated hour the before-image recorded", async () => {
    const csv = [
      HEADER,
      "Late supper,2027-04-04T02:15:00+11:00,Australia/Sydney,2027-04-04T02:30:00+10:00,,,evt_1",
    ].join("\n");
    const [event] = await Effect.runPromise(parseEventsCsv(csv, { snapshot: true }));
    expect(event!.startAt).toBe("2027-04-04T02:15:00+11:00");
    expect(event!.endAt).toBe("2027-04-04T02:30:00+10:00");
  });

  it("re-stamps the offset from a zone that resolves", async () => {
    const csv = [HEADER, "Mehndi,2026-11-14T15:00:00+10:00,Australia/Sydney,,,,evt_1"].join("\n");
    const [event] = await Effect.runPromise(parseEventsCsv(csv, { snapshot: true }));
    expect(event!.startAt).toBe("2026-11-14T15:00:00+11:00");
  });

  it("refuses a zone that does not resolve on a value with no offset", async () => {
    const csv = [HEADER, "Mehndi,2026-09-18T16:00,UTC+10,,,,evt_1"].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv, { snapshot: true })));
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    expect((error as MalformedSpreadsheet).reason).toBe("Timezone must be an IANA timezone name");
  });

  it("still requires an Event Name", async () => {
    const csv = [HEADER, ",2026-09-18T16:00:00+10:00,Australia/Sydney,,,,evt_1"].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv, { snapshot: true })));
    expect((error as MalformedSpreadsheet).reason).toBe("Event Name is required");
  });

  it("reads a URL that is not http(s) as blank, and a cell over the upload cap as stored", async () => {
    const long = "a".repeat(10_050);
    const csv = [
      HEADER,
      `${long},2026-09-18T16:00:00+10:00,Australia/Sydney,,,javascript:alert(1),evt_1`,
    ].join("\n");
    const [event] = await Effect.runPromise(parseEventsCsv(csv, { snapshot: true }));
    expect(event!.name).toBe(long);
    expect(event!.pinterestUrl).toBeNull();
  });

  it("restores a blank Start and a non-http Maps URL as the app would store them", async () => {
    const csv = [
      "Event Name,Start,Timezone,End,Maps URL",
      "Mehndi,,Australia/Sydney,,ftp://maps.example",
    ].join("\n");
    const [event] = await Effect.runPromise(parseEventsCsv(csv, { snapshot: true }));
    expect(event!.id).toBeUndefined();
    expect(event!.startAt).toBe("");
    expect(event!.mapsUrl).toBeNull();
  });

  it("still caps the schedule at MAX_EVENTS", async () => {
    const rows = Array.from(
      { length: MAX_EVENTS + 1 },
      (_, i) => `Event ${i},2026-09-18T16:00:00+10:00,Australia/Sydney,,,,evt_${i}`,
    );
    const error = await Effect.runPromise(
      Effect.flip(parseEventsCsv([HEADER, ...rows].join("\n"), { snapshot: true })),
    );
    expect((error as MalformedSpreadsheet).reason).toBe("too many events");
  });
});

describe("an upload takes the download's formula guard back off", () => {
  const drinks = [{ name: "+1 Drinks" }];

  it("reads every guarded events cell back as it was stored", async () => {
    const csv = [
      EVENTS_HEADER,
      `'+1 Drinks,2026-09-18T16:00:00+10:00,,Australia/Sydney,,'-12 Smith Street,"Black tie\n'- no white\n'- no denim",,,`,
    ].join("\n");
    const [event] = await Effect.runPromise(parseEventsCsv(csv));
    expect(event!.name).toBe("+1 Drinks");
    expect(event!.address).toBe("-12 Smith Street");
    expect(event!.dressCodeDescription).toBe("Black tie\n- no white\n- no denim");
  });

  it("matches a guarded attendance header to its event", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,'+1 Drinks",
      "1,'=Emptyhouse,Ada,'-Dash,x",
    ].join("\n");
    const [family] = await Effect.runPromise(parseGuestsCsv(csv, drinks));
    expect(family!.familyName).toBe("=Emptyhouse");
    expect(family!.guests[0]!.lastName).toBe("-Dash");
    expect(family!.guests[0]!.eventNames).toEqual(["+1 Drinks"]);
  });

  it("removes one quote only, and only where the guard puts one", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,'+1 Drinks",
      "1,''=Kept,O'-Neil,'Ada,x",
    ].join("\n");
    const [family] = await Effect.runPromise(parseGuestsCsv(csv, drinks));
    expect(family!.familyName).toBe("'=Kept");
    expect(family!.guests[0]!.firstName).toBe("O'-Neil");
    expect(family!.guests[0]!.lastName).toBe("'Ada");
  });

  it("still refuses a cell that starts with a bare formula marker", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,'+1 Drinks",
      "1,=Emptyhouse,Ada,Dash,x",
    ].join("\n");
    const error = await Effect.runPromise(Effect.flip(parseGuestsCsv(csv, drinks)));
    expect(error).toBeInstanceOf(FormulaInjectionDetected);
  });

  it("leaves a checkpoint before-image's quotes alone", async () => {
    const csv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,+1 Drinks",
      "fam_a,'=Stored,Ada,Dash,x",
    ].join("\n");
    const [family] = await Effect.runPromise(parseGuestsCsv(csv, drinks, { snapshot: true }));
    expect(family!.familyName).toBe("'=Stored");
    expect(family!.guests[0]!.eventNames).toEqual(["+1 Drinks"]);
  });
});

describe("parseEventsCsv — run of show, getting there and guest policy", () => {
  const HEADER =
    "Event Name,Start,Timezone,Run of Show,Getting There,Children,Plus-Ones,Guest Policy Note";
  const row = (cells: string) =>
    [HEADER, `Kitchen Tea,2026-11-20T16:00,Australia/Sydney,${cells}`].join("\n");
  const parse = (csv: string) => Effect.runPromise(parseEventsCsv(csv));
  const refusal = async (csv: string) => {
    const error = await Effect.runPromise(Effect.flip(parseEventsCsv(csv)));
    expect(error).toBeInstanceOf(MalformedSpreadsheet);
    return error as MalformedSpreadsheet;
  };
  const hours = (count: number, minutes: string, label: (i: number) => string) =>
    Array.from(
      { length: count },
      (_, i) => `${String(i % 24).padStart(2, "0")}:${minutes} ${label(i)}`,
    ).join("\n");

  it("reads every column, normalising each time to HH:MM and skipping blank lines", async () => {
    const [event] = await parse(
      row(
        '"4:00 Tea is poured\n\n   \n  16:45   Garden games \n17:59 Speeches",Park on Sample Lane.,  adults ONLY ,by  invitation,Hats welcome.',
      ),
    );
    expect(event).toMatchObject({
      runOfShow: [
        { time: "04:00", label: "Tea is poured" },
        { time: "16:45", label: "Garden games" },
        { time: "17:59", label: "Speeches" },
      ],
      gettingThere: "Park on Sample Lane.",
      childrenPolicy: "adults_only",
      plusOnePolicy: "by_invitation",
      guestPolicyNote: "Hats welcome.",
    });
    const [other] = await parse(row(",,Children welcome,Welcome,"));
    expect(other).toMatchObject({ childrenPolicy: "children_welcome", plusOnePolicy: "welcome" });
  });

  it("reads blank cells, Not stated, and cells a short row leaves off, as clears", async () => {
    const cleared = {
      runOfShow: [],
      gettingThere: null,
      childrenPolicy: null,
      plusOnePolicy: null,
      guestPolicyNote: null,
    };
    const [event] = await parse(row(",,,not stated,"));
    expect(event).toMatchObject(cleared);
    const [short] = await parse(
      [HEADER, "Kitchen Tea,2026-11-20T16:00,Australia/Sydney"].join("\n"),
    );
    expect(short).toMatchObject(cleared);
  });

  it("leaves every field out when the sheet has none of the columns", async () => {
    const [event] = await parse(
      ["Event Name,Start,Timezone", "Kitchen Tea,2026-11-20T16:00,Australia/Sydney"].join("\n"),
    );
    for (const field of [
      "runOfShow",
      "gettingThere",
      "childrenPolicy",
      "plusOnePolicy",
      "guestPolicyNote",
    ]) {
      expect(event).not.toHaveProperty(field);
    }
  });

  const NO_TIME = "Run of Show lines must start with a 24-hour time (HH:MM)";
  const TWELVE_HOUR = "Run of Show times are 24-hour (16:00, not 4:00 pm)";
  it.each([
    ["a line with no time", '"16:00 Tea\nSpeeches at five"', NO_TIME],
    ["a time past the clock", '"25:00 Late"', NO_TIME],
    ["a minute past the hour", '"16:60 Late"', NO_TIME],
    ["text before the time", '"x16:00 Tea"', NO_TIME],
    ["a third minute digit", '"16:000 Tea"', NO_TIME],
    ["a 12-hour time", '"4pm Tea"', TWELVE_HOUR],
    ["an afternoon time on a 12-hour clock", '"4:00 pm Tea"', TWELVE_HOUR],
    ["a time after midnight on a 12-hour clock", '"12:30 am Carriages"', TWELVE_HOUR],
    ["a 12-hour time in capitals", '"4:00 PM Tea"', TWELVE_HOUR],
    ["a 12-hour time with stops", '"4:00 p.m. Tea"', TWELVE_HOUR],
    ["a 12-hour time with nothing after it", '"4:00 pm"', TWELVE_HOUR],
    ["a 12-hour time after spaces", '"   4:00 pm Tea"', TWELVE_HOUR],
    ["a 12-hour time on a later line", '"16:00 Tea\n5:30 pm Speeches"', TWELVE_HOUR],
    ["a time with no label", '"16:00   "', "Run of Show lines need a label after the time"],
    [
      "a label over 200 characters",
      `"16:00 ${"x".repeat(201)}"`,
      "Run of Show labels must be at most 200 characters",
    ],
    [
      "more than 40 lines",
      `"${hours(41, "00", (i) => `Item ${i}`)}"`,
      "Run of Show holds at most 40 items",
    ],
  ])("refuses %s in Run of Show", async (_case, cell, reason) => {
    const error = await refusal(row(`${cell},,,,`));
    expect(error.reason).toBe(reason as MalformedSpreadsheet["reason"]);
    expect(error.atRow).toBe(2);
    expect(error.atColumn).toBe(4);
  });

  it("reads a label that starts with PM after an hour past 12", async () => {
    const [event] = await parse(
      row('"16:00 PM speech\n17:00 pmb drinks\n18:00 Doors open, bar from 7 pm",,,,'),
    );
    expect(event!.runOfShow).toEqual([
      { time: "16:00", label: "PM speech" },
      { time: "17:00", label: "pmb drinks" },
      { time: "18:00", label: "Doors open, bar from 7 pm" },
    ]);
  });

  it("takes a label of exactly 200 characters, 40 times over", async () => {
    const [event] = await parse(row(`"${hours(40, "30", () => "y".repeat(200))}",,,,`));
    expect(event!.runOfShow).toHaveLength(40);
  });

  it("refuses a Children or Plus-Ones value that is not one of the presets", async () => {
    const children = await refusal(row(",,Kids fine,,"));
    expect(children).toMatchObject({
      reason: "Children must be Adults only, Children welcome or blank",
      atRow: 2,
      atColumn: 6,
    });
    const plusOnes = await refusal(row(",,,Yes,"));
    expect(plusOnes).toMatchObject({
      reason: "Plus-Ones must be By invitation, Welcome or blank",
      atRow: 2,
      atColumn: 7,
    });
  });

  it("reads a before-image leniently", async () => {
    const [event] = await Effect.runPromise(
      parseEventsCsv(
        row('"16:00 Tea\nnot a line\n99:99 Late\n11:00 PM speech",,Sometimes,Maybe,'),
        { snapshot: true },
      ),
    );
    expect(event).toMatchObject({
      runOfShow: [
        { time: "16:00", label: "Tea" },
        { time: "11:00", label: "PM speech" },
      ],
      childrenPolicy: null,
      plusOnePolicy: null,
    });
  });
});

describe("parseGuestsCsv — { withJoy: true } (a translated WithJoy file)", () => {
  const HEADER = "Family ID,Family Name,Guest First Name,Guest Last Name";

  it("groups by Family ID and reads the last three columns by position, whatever the events are called", async () => {
    const events = [{ name: "WithJoy ID" }, { name: "Guest Email" }, { name: "Guest ID" }];
    const csv = [
      `${HEADER},WithJoy ID,Guest Email,Guest ID,WithJoy ID,Person,Place`,
      "wj-1,Smith,Ana,Smith,x,x,x,made-up-1,,",
      "wj-2,Smith,Ben,Smith,,x,,,,",
      "wj-1,Smith,Carla,,,,,made-up-3,,",
    ].join("\n");
    const base = { nickname: null, lastName: "Smith" };
    expect(await Effect.runPromise(parseGuestsCsv(csv, events, { withJoy: true }))).toEqual([
      {
        familyName: "Smith",
        guests: [
          {
            ...base,
            firstName: "Ana",
            eventNames: ["WithJoy ID", "Guest Email", "Guest ID"],
            externalId: "made-up-1",
            sheetRow: 2,
          },
          {
            ...base,
            firstName: "Carla",
            lastName: "",
            eventNames: [],
            externalId: "made-up-3",
            sheetRow: 4,
          },
        ],
      },
      {
        familyName: "Smith",
        guests: [{ ...base, firstName: "Ben", eventNames: ["Guest Email"], sheetRow: 3 }],
      },
    ]);
  });

  it("reads each answer back from the row it was given to", async () => {
    const answers = new Map([
      [2, { person: "same", about: "gst_1 fam_1" }],
      [3, { place: "move", about: 'gst_2, "fam_2";=x' }],
      [4, { person: "new", place: "keep", about: "gst_3" }],
      [9, { person: "same", about: "gst_9" }],
    ] as const);
    const file = "First Name,Last Name,Party,Name on Envelope\nAna,,,\nBen,,,\nCarla,,,\nDan,,,";
    const translated = await Effect.runPromise(
      translateWithJoy(file, [], { mainEvent: null, answers }),
    );
    const families = await Effect.runPromise(
      parseGuestsCsv(translated!.csv, [], { withJoy: true }),
    );
    expect(families.flatMap((f) => f.guests.map((g) => [g.sheetRow, g.answer]))).toEqual([
      [2, answers.get(2)],
      [3, answers.get(3)],
      [4, answers.get(4)],
      [5, undefined],
    ]);
  });

  it("refuses a sheet that does not end in the three columns", async () => {
    const csv = [`${HEADER},Ceremony,Reception,Brunch`, "wj-1,Smith,Ana,Smith,x,x,x"].join("\n");
    const events = [{ name: "Ceremony" }, { name: "Reception" }, { name: "Brunch" }];
    const error = await Effect.runPromise(
      Effect.flip(parseGuestsCsv(csv, events, { withJoy: true })),
    );
    expect(error).toBeInstanceOf(MissingRequiredColumn);
  });

  it("gives an ordinary upload's guest its Family ID cell, and a before-image's none", async () => {
    const csv = [HEADER, "1,Smith,Ana,Smith", "2,Smith,Ben,Smith", " ,Smith,Carla,Smith"].join(
      "\n",
    );
    const guest = (firstName: string) => ({
      firstName,
      lastName: "Smith",
      nickname: null,
      eventNames: [],
    });
    expect(await Effect.runPromise(parseGuestsCsv(csv, []))).toEqual([
      {
        familyName: "Smith",
        guests: [
          { ...guest("Ana"), sheetHousehold: "1" },
          { ...guest("Ben"), sheetHousehold: "2" },
          guest("Carla"),
        ],
      },
    ]);
    const [restored] = await Effect.runPromise(parseGuestsCsv(csv, [], { snapshot: true }));
    expect(restored!.guests[0]).toEqual(guest("Ana"));
  });
});
