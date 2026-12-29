import { describe, expect, it } from "bun:test";

import { Effect } from "effect";

import { serialiseCsv } from "../../src/lib/csv";
import { CIRE_METRICS } from "../../src/metrics";
import {
  FormulaInjectionDetected,
  MalformedSpreadsheet,
  parseGuestsCsv,
} from "../../src/services/spreadsheet";
import { translateWithJoy } from "../../src/services/withjoy";
import { counterValue } from "../test-helpers/metrics-harness";

const TEMPLATE_HEADERS = [
  "First Name",
  "Last Name",
  "Email (Optional)",
  "Phone Number (Optional)",
  "Name on Envelope (Optional)",
  "Party (Optional)",
  "Address Line 1 (Optional)",
  "Address Line 2 (Optional)",
  "City (Optional)",
  "State/Region (Optional)",
  "Postal Code (Optional)",
  "Country (Optional)",
  "Tags (Optional)",
] as const;

const EXPORT_HEADERS = [
  "Title (Optional)",
  "First Name",
  "Last Name",
  "Suffix (Optional)",
  ...TEMPLATE_HEADERS.slice(2),
  "ID",
] as const;

const EVENTS = [{ name: "Ceremony" }, { name: "Rehearsal Dinner" }];

type Row = Readonly<Record<string, string>>;

const file = (headers: readonly string[], rows: readonly Row[]): string =>
  serialiseCsv(
    headers,
    rows.map((row) => headers.map((h) => row[h] ?? row[h.replace(" (Optional)", "")] ?? "")),
    { guard: false },
  );

const guest = (first: string, last = "", rest: Row = {}): Row => ({
  "First Name": first,
  "Last Name": last,
  ...rest,
});

const translate = (content: string, mainEvent: string | null = null, events = EVENTS) =>
  Effect.runPromise(translateWithJoy(content, events, { mainEvent, answers: new Map() }));

const refusal = (content: string) =>
  Effect.runPromise(
    Effect.flip(translateWithJoy(content, EVENTS, { mainEvent: null, answers: new Map() })),
  );

async function read(content: string, mainEvent: string | null = null, events = EVENTS) {
  const translated = await translate(content, mainEvent, events);
  if (translated === null) throw new Error("the file was not read as WithJoy's");
  const families = await Effect.runPromise(
    parseGuestsCsv(translated.csv, events, { withJoy: true }),
  );
  return { ...translated, families };
}

const households = async (content: string): Promise<string[][]> =>
  (await read(content)).families.map((f) => f.guests.map((g) => g.firstName));

const invited = async (content: string, mainEvent: string | null) => {
  const { families, report } = await read(content, mainEvent);
  const eventsOf = new Map(
    families.flatMap((f) => f.guests.map((g) => [g.firstName, [...g.eventNames]] as const)),
  );
  return { eventsOf, report };
};

describe("translateWithJoy", () => {
  it("W1 recognises the template and the export in any case, with and without (Optional), and no other file", async () => {
    const spellings: readonly ((h: string) => string)[] = [
      (h) => h,
      (h) => h.toUpperCase(),
      (h) => h.toLowerCase(),
      (h) => h.replace(" (Optional)", ""),
      (h) => `  ${h.replace(" (Optional)", "").toUpperCase()} `,
    ];
    for (const spell of spellings) {
      for (const [kind, headers] of [
        ["template", TEMPLATE_HEADERS],
        ["export", EXPORT_HEADERS],
      ] as const) {
        const format = `withjoy_${kind}`;
        const before = await counterValue(CIRE_METRICS.importGuestSheetRead, { format });
        const content = [headers.map(spell).join(","), headers.map(() => "a").join(",")].join("\n");
        expect((await translate(content))?.report.kind).toBe(kind);
        expect(await counterValue(CIRE_METRICS.importGuestSheetRead, { format })).toBe(before + 1);
      }
    }

    const before = await counterValue(CIRE_METRICS.importGuestSheetRead, { format: "cire" });
    const others = [
      ...["First Name", "Last Name", "Party (Optional)", "Name on Envelope (Optional)"].map(
        (missing) => EXPORT_HEADERS.filter((h) => h !== missing),
      ),
      [...EXPORT_HEADERS, "Family Name"],
      [...EXPORT_HEADERS, "Guest First Name"],
    ];
    for (const headers of others) {
      expect(await translate(file(headers, [guest("Ana", "Silva")]))).toBeNull();
    }
    expect(await counterValue(CIRE_METRICS.importGuestSheetRead, { format: "cire" })).toBe(
      before + others.length,
    );
  });

  it("W2 groups by Party, and by envelope name only in the template and only when Party is blank", async () => {
    const rows = [
      guest("Ana", "Silva", { Party: "Table A", "Name on Envelope": "The Silvas" }),
      guest("Ben", "Okafor", { "Name on Envelope": "The Silvas" }),
      guest("Carla", "Silva", { Party: " table  a " }),
      guest("Dan", "Okafor", { "Name on Envelope": "the silvas " }),
      guest("Ena", "Lee"),
      guest("Fay", "Lee"),
    ];
    expect(await households(file(TEMPLATE_HEADERS, rows))).toEqual([
      ["Ana", "Carla"],
      ["Ben", "Dan"],
      ["Ena"],
      ["Fay"],
    ]);
    expect(await households(file(EXPORT_HEADERS, rows))).toEqual([
      ["Ana", "Carla"],
      ["Ben"],
      ["Dan"],
      ["Ena"],
      ["Fay"],
    ]);
  });

  it("W3 names a household by its guests' surnames and keeps two of one name apart", async () => {
    const long = (letter: string) => letter.repeat(90);
    const party = (name: string, ...guests: [string, string?][]) =>
      guests.map(([first, last]) => guest(first, last, { Party: name }));
    const { families, report } = await read(
      file(EXPORT_HEADERS, [
        ...party("1", ["Ana", "Silva"], ["Ben", " silva "]),
        ...party("2", ["Carla", "Silva"], ["Dan"], ["Ena", "Okafor"]),
        ...party("3", ["Fay", "Silva"], ["Gus", "Okafor"], ["Hal", "Lee"]),
        ...party("4", ["Ida"], ["Jo"]),
        ...party("5", ["Kim", long("a")], ["Lou", long("b")], ["Max", long("c")]),
        ...party("6", ["Ned", "Silva"]),
      ]),
    );
    expect(families.map((f) => f.familyName)).toEqual([
      "Silva",
      "Silva & Okafor",
      "Silva, Okafor & Lee",
      "Ida & Jo",
      long("a"),
      "Silva",
    ]);
    expect(families.at(-1)!.guests.map((g) => g.firstName)).toEqual(["Ned"]);
    expect(report).toMatchObject({ households: 6, guests: 14 });
  });

  it("W3 cuts a single surname of any length to a household's name, never through a character", async () => {
    const flower = "\u{1f490}";
    for (const [surname, name] of [
      ["a".repeat(200), "a".repeat(200)],
      ["a".repeat(10_000), "a".repeat(200)],
      [`${"a".repeat(199)}${flower}${"b".repeat(50)}`, "a".repeat(199)],
      [`${"a".repeat(198)}${flower}${"b".repeat(50)}`, `${"a".repeat(198)}${flower}`],
    ] as const) {
      const rows = [guest("Ana", surname, { Party: "1" }), guest("Ben", "", { Party: "1" })];
      const { families } = await read(file(EXPORT_HEADERS, rows));
      expect(families[0]!.familyName).toBe(name);
      expect(families[0]!.guests[0]!.lastName).toBe(surname);
    }
  });

  it("W4 reads any reply that ends in Accept or Decline, and refuses one it cannot read where it stands", async () => {
    const headers = [...EXPORT_HEADERS, "RSVP", "RSVP / Rehearsal Dinner"];
    const side = (first: string, reply: string) =>
      guest(first, "Silva", { "RSVP / Rehearsal Dinner": reply });
    const { report } = await read(
      file(headers, [
        side("Ana", "Joyfully Accept"),
        side("Ben", "  regretfully   DECLINE "),
        side("Carla", "accept"),
        side("Dan", ""),
        side("Ena", "  "),
      ]),
    );
    expect(report.sideEvents).toEqual({
      items: [{ name: "Rehearsal Dinner", matched: "Rehearsal Dinner", replied: 3, noReply: 2 }],
      more: 0,
    });

    for (const column of ["RSVP", "RSVP / Rehearsal Dinner"]) {
      const error = await refusal(
        file(headers, [guest("Ana"), {}, guest("Ben", "", { [column]: "Maybe" })]),
      );
      expect(error).toBeInstanceOf(MalformedSpreadsheet);
      expect(error).toMatchObject({
        reason: "RSVP must end in Accept or Decline, or be blank",
        atRow: 4,
        atColumn: headers.indexOf(column) + 1,
        sheet: "guests",
      });
    }
  });

  it("W5 invites everyone to the event picked as the main one, and nobody when none is", async () => {
    const content = file(
      [...EXPORT_HEADERS, "RSVP"],
      [guest("Ana", "", { RSVP: "Accept" }), guest("Ben", "", { RSVP: "Decline" }), guest("Carla")],
    );
    const picked = await invited(content, " ceremony ");
    expect([...picked.eventsOf.values()]).toEqual([["Ceremony"], ["Ceremony"], ["Ceremony"]]);
    expect(picked.report.mainEvent).toBe("Ceremony");
    expect(picked.report.eventOptions).toEqual(["Ceremony", "Rehearsal Dinner"]);

    for (const mainEvent of [null, "Brunch"]) {
      const none = await invited(content, mainEvent);
      expect([...none.eventsOf.values()]).toEqual([[], [], []]);
      expect(none.report.mainEvent).toBeNull();
    }
  });

  it("W6 invites to a side event only those who replied, and lists one the schedule lacks", async () => {
    const content = file(
      [...EXPORT_HEADERS, "RSVP", "rsvp/rehearsal  dinner", "RSVP / Brunch"],
      [
        guest("Ana", "", { "rsvp/rehearsal  dinner": "Accept", "RSVP / Brunch": "Accept" }),
        guest("Ben", "", { "rsvp/rehearsal  dinner": "Decline" }),
        guest("Carla"),
      ],
    );
    const { eventsOf, report } = await invited(content, "Ceremony");
    expect([...eventsOf]).toEqual([
      ["Ana", ["Ceremony", "Rehearsal Dinner"]],
      ["Ben", ["Ceremony", "Rehearsal Dinner"]],
      ["Carla", ["Ceremony"]],
    ]);
    const brunch = { name: "Brunch", matched: null, replied: 1, noReply: 2 };
    expect(report.sideEvents).toEqual({
      items: [
        { name: "rehearsal  dinner", matched: "Rehearsal Dinner", replied: 2, noReply: 1 },
        brunch,
      ],
      more: 0,
    });

    const asMain = await invited(content, "Rehearsal Dinner");
    expect([...asMain.eventsOf.values()]).toEqual([
      ["Rehearsal Dinner"],
      ["Rehearsal Dinner"],
      ["Rehearsal Dinner"],
    ]);
    expect(asMain.report.sideEvents).toEqual({ items: [brunch], more: 0 });
  });

  it("W6 lists at most 50 side events, those the schedule has first, and still invites to every one it has", async () => {
    const names = Array.from({ length: 60 }, (_, i) => `Brunch ${i}`);
    const columns = [...names, "Rehearsal Dinner"].map((name) => `RSVP / ${name}`);
    const { families, report } = await read(
      file(
        [...EXPORT_HEADERS, ...columns],
        [guest("Ana", "", Object.fromEntries(columns.map((c) => [c, "Accept"])))],
      ),
    );
    expect(report.sideEvents.items).toHaveLength(50);
    expect(report.sideEvents.more).toBe(11);
    expect(report.sideEvents.items[0]).toMatchObject({ matched: "Rehearsal Dinner" });
    expect(families[0]!.guests[0]!.eventNames).toEqual(["Rehearsal Dinner"]);
  });

  it("W7 lists every column it does not read under its reason, cut and counted", async () => {
    const long = `${"q".repeat(63)}\u{1f490}${"q".repeat(40)}`;
    const questions = [long, "=Song?", ...Array.from({ length: 18 }, (_, i) => `Question ${i}`)];
    const headers = [
      ...EXPORT_HEADERS,
      "RSVP",
      "RSVP / Brunch",
      ...questions,
      "Tags (Optional)",
      "",
    ];
    const { report } = await read(file(headers, [guest("Ana")]));
    expect(report.ignored).toEqual([
      { why: "replies", columns: ["RSVP", "RSVP / Brunch"], more: 0 },
      {
        why: "contact",
        columns: [
          "Email (Optional)",
          "Phone Number (Optional)",
          "Address Line 1 (Optional)",
          "Address Line 2 (Optional)",
          "City (Optional)",
          "State/Region (Optional)",
          "Postal Code (Optional)",
          "Country (Optional)",
        ],
        more: 0,
      },
      { why: "titles", columns: ["Title (Optional)", "Suffix (Optional)"], more: 0 },
      { why: "tags", columns: ["Tags (Optional)"], more: 0 },
      {
        why: "answers",
        columns: [`${"q".repeat(63)}\u{1f490}`, ...questions.slice(1)],
        more: 1,
      },
    ]);
    const listed = report.ignored.reduce((n, entry) => n + entry.columns.length + entry.more, 0);
    const readColumns = ["First Name", "Last Name", "Party", "Name on Envelope", "ID"];
    expect(listed + readColumns.length).toBe(headers.filter((h) => h !== "").length);
  });

  it("W8 scans for formulas only the cells it stores", async () => {
    const headers = [...EXPORT_HEADERS, "=Dietary?"];
    const loose = guest("Ana", "Silva", {
      "Phone Number": "+61 400 000 000",
      "Address Line 1": "-12 Made Up Street",
      Party: "@home",
      "Name on Envelope": "=The Silvas",
      "=Dietary?": "=none",
    });
    expect((await read(file(headers, [loose]))).report.guests).toBe(1);

    for (const column of ["First Name", "Last Name", "ID"] as const) {
      const error = await refusal(
        file(headers, [loose, { ...guest("Ben", "Silva"), [column]: " =1+1" }]),
      );
      expect(error).toBeInstanceOf(FormulaInjectionDetected);
      expect(error).toMatchObject({
        row: 3,
        column: headers.indexOf(column) + 1,
        sheet: "guests",
      });
    }
  });

  it("W9 refuses a name or an ID longer than a cell may be, and says where it is", async () => {
    const longest = "a".repeat(10_000);
    for (const column of ["First Name", "Last Name", "ID"] as const) {
      const sheet = (value: string) =>
        file(EXPORT_HEADERS, [guest("Ana"), guest("Ben", "", { [column]: value })]);
      expect((await read(sheet(longest))).families).toHaveLength(2);
      expect(await refusal(sheet(`${longest}a`))).toMatchObject({
        reason: "cell too large",
        atRow: 3,
        atColumn: EXPORT_HEADERS.indexOf(column) + 1,
        sheet: "guests",
      });
    }
  });

  it("W9 refuses a repeated ID at its second row, and leaves out and lists a row with no first name", async () => {
    const rejected = { reason: "malformed" };
    const before = await counterValue(CIRE_METRICS.importParseRejected, rejected);
    const error = await refusal(
      file(EXPORT_HEADERS, [
        guest("Ana", "", { ID: "wj-guest-1" }),
        guest("Ben"),
        guest("Carla"),
        guest("Dan", "", { ID: " wj-guest-1 " }),
      ]),
    );
    expect(error).toMatchObject({
      reason: "ID must be different on every row",
      atRow: 5,
      atColumn: EXPORT_HEADERS.indexOf("ID") + 1,
      sheet: "guests",
    });
    expect(await counterValue(CIRE_METRICS.importParseRejected, rejected)).toBe(before + 1);

    const { families, report } = await read(
      file(
        [...EXPORT_HEADERS, "RSVP"],
        [
          guest("Ana", "Silva", { Party: "1" }),
          guest("", "Okafor", { Party: "1", RSVP: "Maybe" }),
          { "Phone Number": "+61 400 000 000", Tags: "Family" },
          guest("+1", "", { Party: "1" }),
          guest("Ben", "Silva", { Party: "1" }),
        ],
      ),
    );
    expect(report.unnamedRows).toEqual({ rows: [3, 5], more: 0 });
    expect(families.map((f) => [f.familyName, f.guests.map((g) => g.firstName)])).toEqual([
      ["Silva", ["Ana", "Ben"]],
    ]);

    const many = Array.from({ length: 21 }, () => guest("", "Silva"));
    expect((await read(file(EXPORT_HEADERS, [guest("Ana"), ...many]))).report.unnamedRows).toEqual({
      rows: Array.from({ length: 20 }, (_, i) => i + 3),
      more: 1,
    });
  });

  it("W10 keeps out of the translation everything Cire does not import", async () => {
    const headers = [...EXPORT_HEADERS, "RSVP", "RSVP / Brunch", "Song request"];
    const secrets: Row = {
      Title: "Professor",
      Suffix: "Esquire",
      Email: "ana@example.test",
      "Phone Number": "+61 400 000 000",
      "Name on Envelope": "Envelope of Ana",
      Party: "Party of Ana",
      "Address Line 1": "12 Made Up Street",
      "Address Line 2": "Flat 9",
      City: "Nowhere",
      "State/Region": "Nostate",
      "Postal Code": "00000",
      Country: "Noland",
      Tags: "Colleague",
      RSVP: "Joyfully Accept",
      "RSVP / Brunch": "Regretfully Decline",
      "Song request": "A made up song",
    };
    const translated = await translate(
      file(headers, [guest("Ana", "Silva", { ...secrets, ID: "wj-guest-1" })]),
      "Ceremony",
    );
    expect(translated!.csv).toBe(
      [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Ceremony,WithJoy ID,Person,Place",
        "wj-1,Silva,Ana,Silva,x,wj-guest-1,,",
      ].join("\r\n"),
    );
    for (const secret of Object.values(secrets)) expect(translated!.csv).not.toContain(secret);
  });

  it("refuses a file that names nobody, since applying it would delete every household", async () => {
    for (const rows of [[], [{ Tags: "Family" }], [guest("", "Silva"), guest("+1")]]) {
      expect(await refusal(file(EXPORT_HEADERS, rows))).toMatchObject({
        reason: "no rows in guests sheet",
        sheet: "guests",
      });
    }
  });
});
