import { Effect } from "effect";

import { serialiseCsv, unguardCsvCell } from "../lib/csv";
import { GUEST_SHEET_FIXED_HEADERS, WITHJOY_SHEET_HEADERS } from "../lib/sheet-headers";
import { bucketParseReason, metricGuestSheetRead, metricImportParseRejected } from "../metrics";
import { MAX_CELL_LENGTH, type RowAnswer } from "../schemas/import";
import { isFormulaCell, normaliseName } from "./guest-event-validation";
import {
  FormulaInjectionDetected,
  MalformedSpreadsheet,
  parseCsvBounded,
  withSheet,
  type MalformedSpreadsheetReason,
  type SpreadsheetParseError,
} from "./spreadsheet";

/** A list that only informs: at most {@link MAX_ITEMS} items, then a count. */
export interface Listed<T> {
  readonly items: readonly T[];
  readonly more: number;
}

const MAX_ITEMS = 50;

/** The first of `items`, and how many more there are. */
export const listed = <T>(items: readonly T[]): Listed<T> => ({
  items: items.slice(0, MAX_ITEMS),
  more: Math.max(0, items.length - MAX_ITEMS),
});

/** Why Cire leaves a column of a WithJoy file behind. */
export type IgnoredReason = "contact" | "replies" | "tags" | "titles" | "answers";

/**
 * What a WithJoy file holds and what Cire takes from it, as the preview tells
 * the couple. Names from the file are cut to 64 characters, and it holds no
 * contact detail, reply or ID.
 */
export interface WithJoyFileReport {
  readonly kind: "template" | "export";
  readonly households: number;
  readonly guests: number;
  /** The Cire event everyone in the file is invited to; null when none is
   *  picked, or the schedule no longer has it. */
  readonly mainEvent: string | null;
  /** The schedule's event names, each once. */
  readonly eventOptions: readonly string[];
  /** The file's other events, those the schedule has first. `matched` is the
   *  Cire event of that name. Two columns of one name are one event. */
  readonly sideEvents: Listed<{
    readonly name: string;
    readonly matched: string | null;
    readonly replied: number;
    readonly noReply: number;
  }>;
  /** The columns Cire does not import, by reason: at most 20 each, then a count. */
  readonly ignored: readonly {
    readonly why: IgnoredReason;
    readonly columns: readonly string[];
    readonly more: number;
  }[];
  /** The rows of the couple's own file left out for want of a first name: at
   *  most 20, then a count. */
  readonly unnamedRows: { readonly rows: readonly number[]; readonly more: number };
}

const MAX_LISTED = 20;
const MAX_SHOWN_NAME = 64;
const MAX_HOUSEHOLD_NAME = 200;

const MENTIONS_ENVELOPE_RE = /name\s+on\s+envelope/i;
const OPTIONAL_SUFFIX_RE = /\s*\(optional\)$/;
const SIDE_EVENT_RE = /^rsvp\s*\/\s*(.+)$/is;
const REPLIED_RE = /(?:accept|decline)$/i;
const PLUS_NUMBER_RE = /^[+\uff0b]\s*\d+$/;

const IGNORED_ORDER: readonly IgnoredReason[] = ["replies", "contact", "titles", "tags", "answers"];

const IGNORED_COLUMNS: ReadonlyMap<string, IgnoredReason> = new Map([
  ["title", "titles"],
  ["suffix", "titles"],
  ["email", "contact"],
  ["phone number", "contact"],
  ["address line 1", "contact"],
  ["address line 2", "contact"],
  ["city", "contact"],
  ["state/region", "contact"],
  ["postal code", "contact"],
  ["country", "contact"],
  ["tags", "tags"],
  ["rsvp", "replies"],
]);

const READ_COLUMNS: ReadonlySet<string> = new Set([
  "first name",
  "last name",
  "party",
  "name on envelope",
  "id",
]);

interface SideEvent {
  readonly name: string;
  readonly norm: string;
  replied: number;
}

interface Columns {
  readonly kind: WithJoyFileReport["kind"];
  readonly first: number;
  readonly last: number;
  readonly party: number;
  readonly envelope: number;
  readonly id: number;
  readonly replies: ReadonlyMap<number, SideEvent | null>;
  readonly sideEvents: readonly SideEvent[];
  readonly ignored: WithJoyFileReport["ignored"];
}

interface FileGuest {
  readonly first: string;
  readonly last: string;
  readonly id: string;
  readonly household: number;
  readonly repliedTo: ReadonlySet<SideEvent>;
}

/** A name as the preview shows it: at most 64 characters. */
export const shown = (name: string): string =>
  name.length <= MAX_SHOWN_NAME ? name : [...name].slice(0, MAX_SHOWN_NAME).join("");

const headerKey = (header: string): string => normaliseName(header).replace(OPTIONAL_SUFFIX_RE, "");

function readColumns(header: readonly string[]): Columns | null {
  const keys = header.map(headerKey);
  const at = (key: string) => keys.indexOf(key);
  const [first, last, party, envelope] = [
    at("first name"),
    at("last name"),
    at("party"),
    at("name on envelope"),
  ];
  if (first === -1 || last === -1 || party === -1 || envelope === -1) return null;
  if (at("family name") !== -1 || at("guest first name") !== -1) return null;

  const id = at("id");
  const seen = new Set<string>();
  const replies = new Map<number, SideEvent | null>();
  const sideEvents = new Map<string, SideEvent>();
  const ignored = new Map<IgnoredReason, string[]>();
  for (const [c, key] of keys.entries()) {
    const label = header[c]!.trim();
    if (label.length === 0) continue;
    const isFirst = !seen.has(key);
    seen.add(key);
    if (isFirst && READ_COLUMNS.has(key)) continue;

    const sideName = SIDE_EVENT_RE.exec(label)?.[1];
    if (sideName !== undefined) {
      const norm = normaliseName(sideName);
      const event = sideEvents.get(norm) ?? { name: sideName, norm, replied: 0 };
      sideEvents.set(norm, event);
      replies.set(c, event);
    } else if (isFirst && key === "rsvp") {
      replies.set(c, null);
    }
    const why =
      sideName !== undefined
        ? "replies"
        : ((isFirst ? IGNORED_COLUMNS.get(key) : undefined) ?? "answers");
    const columns = ignored.get(why);
    if (columns) columns.push(label);
    else ignored.set(why, [label]);
  }

  return {
    kind: id === -1 ? "template" : "export",
    first,
    last,
    party,
    envelope,
    id,
    replies,
    sideEvents: [...sideEvents.values()],
    ignored: IGNORED_ORDER.flatMap((why) => {
      const columns = ignored.get(why);
      return columns === undefined
        ? []
        : [
            {
              why,
              columns: columns.slice(0, MAX_LISTED).map(shown),
              more: Math.max(0, columns.length - MAX_LISTED),
            },
          ];
    }),
  };
}

const refuse = (reason: MalformedSpreadsheetReason, row: number, column: number) =>
  Effect.fail(new MalformedSpreadsheet({ reason, atRow: row + 1, atColumn: column + 1 }));

function readGuests(rows: readonly (readonly string[])[], cols: Columns) {
  return Effect.gen(function* () {
    const guests: FileGuest[] = [];
    const unnamedRows: number[] = [];
    const householdOf = new Map<string, number>();
    const ids = new Set<string>();
    let households = 0;

    for (let r = 1; r < rows.length; r += 1) {
      const row = rows[r]!;
      const cell = (c: number) => row[c] ?? "";
      const stored = (c: number) => unguardCsvCell(cell(c)).trim();
      const first = stored(cols.first);
      const last = stored(cols.last);
      const id = stored(cols.id);
      const party = normaliseName(cell(cols.party));
      const envelope = normaliseName(cell(cols.envelope));
      if ([first, last, id, party, envelope].every((value) => value.length === 0)) continue;
      if (first.length === 0 || PLUS_NUMBER_RE.test(first)) {
        unnamedRows.push(r + 1);
        continue;
      }

      for (const c of [cols.first, cols.last, cols.id]) {
        if (isFormulaCell(cell(c))) {
          return yield* Effect.fail(
            new FormulaInjectionDetected({
              row: r + 1,
              column: c + 1,
              snippet: cell(c).trim().slice(0, 10),
            }),
          );
        }
        if (stored(c).length > MAX_CELL_LENGTH) return yield* refuse("cell too large", r, c);
      }
      if (id.length > 0) {
        if (ids.has(id)) return yield* refuse("ID must be different on every row", r, cols.id);
        ids.add(id);
      }

      const repliedTo = new Set<SideEvent>();
      for (let c = 0; c < row.length; c += 1) {
        const event = cols.replies.get(c);
        const reply = event === undefined ? "" : cell(c).trim();
        if (reply.length === 0) continue;
        if (!REPLIED_RE.test(reply)) {
          return yield* refuse("RSVP must end in Accept or Decline, or be blank", r, c);
        }
        if (event) repliedTo.add(event);
      }
      for (const event of repliedTo) event.replied += 1;

      const key =
        party.length > 0
          ? `party:${party}`
          : cols.kind === "template" && envelope.length > 0
            ? `envelope:${envelope}`
            : `row:${r}`;
      let household = householdOf.get(key);
      if (household === undefined) {
        household = households;
        households += 1;
        householdOf.set(key, household);
      }
      guests.push({ first, last, id, household, repliedTo });
    }

    if (guests.length === 0) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: "no rows in guests sheet" }));
    }
    return { guests, households, unnamedRows };
  });
}

function distinctNames(names: readonly string[]): string[] {
  const byNorm = new Map<string, string>();
  for (const name of names) {
    const norm = normaliseName(name);
    if (norm.length > 0 && !byNorm.has(norm)) byNorm.set(norm, name);
  }
  return [...byNorm.values()];
}

/**
 * The name of a household a WithJoy file makes: its guests' last names, each
 * once, in file order, or their first names when none has a last name. The
 * first name alone, cut to 200 characters, when they are longer together.
 */
export function householdName(
  guests: readonly { readonly first: string; readonly last: string }[],
): string {
  const surnames = distinctNames(guests.map((g) => g.last));
  const names = surnames.length > 0 ? surnames : distinctNames(guests.map((g) => g.first));
  const joined =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} & ${names.at(-1)!}` : names[0]!;
  return joined.length <= MAX_HOUSEHOLD_NAME
    ? joined
    : names[0]!.slice(0, MAX_HOUSEHOLD_NAME).replace(/[\uD800-\uDBFF]$/, "");
}

function answerCells(answer: RowAnswer | undefined): readonly [person: string, place: string] {
  if (answer === undefined) return ["", ""];
  const cell = (choice: string | undefined) =>
    choice === undefined ? "" : `${choice} ${answer.about}`;
  return [cell(answer.person), cell(answer.place)];
}

/**
 * Read an uploaded guests sheet as WithJoy's import template or "Export All
 * Guests" file, and write what Cire imports from it as a Cire guests sheet for
 * `parseGuestsCsv(…, { withJoy: true })`. Null when the headers are not
 * WithJoy's: the sheet is then Cire's own, for `parseGuestsCsv` as it is.
 *
 * Call it once for each uploaded guests sheet, since it counts the sheet's
 * format. `csv` is the only part of the file that may be stored: it holds each
 * guest's name, ID and invitations, and nothing else the file says. The same
 * `content` always gives the same rows, and `picks.answers` is keyed by them.
 *
 * Everyone is invited to `picks.mainEvent`; to another event of the file, only
 * those who replied to it. An error carries the row and column of the file the
 * couple holds.
 */
export function translateWithJoy(
  content: string,
  events: readonly { readonly name: string }[],
  picks: {
    readonly mainEvent: string | null;
    readonly answers: ReadonlyMap<number, RowAnswer>;
  },
): Effect.Effect<
  { readonly csv: string; readonly report: WithJoyFileReport } | null,
  SpreadsheetParseError
> {
  return Effect.gen(function* () {
    if (!MENTIONS_ENVELOPE_RE.test(content)) {
      metricGuestSheetRead("cire");
      return null;
    }
    const parsed = parseCsvBounded(content);
    if (!parsed.ok) return yield* Effect.fail(new MalformedSpreadsheet({ reason: parsed.reason }));
    const cols = readColumns(parsed.rows[0] ?? []);
    if (cols === null) {
      metricGuestSheetRead("cire");
      return null;
    }
    metricGuestSheetRead(`withjoy_${cols.kind}`);

    const { guests, households, unnamedRows } = yield* readGuests(parsed.rows, cols);

    const eventOptions = distinctNames(events.map((e) => e.name));
    const optionByNorm = new Map(eventOptions.map((name) => [normaliseName(name), name]));
    const mainNorm = picks.mainEvent === null ? null : normaliseName(picks.mainEvent);
    const mainEvent = mainNorm === null ? null : (optionByNorm.get(mainNorm) ?? null);
    const sideEvents = cols.sideEvents
      .filter((event) => mainEvent === null || event.norm !== mainNorm)
      .map((event) => ({ event, matched: optionByNorm.get(event.norm) ?? null }));
    const schedule = (inIt: boolean) =>
      sideEvents.filter(({ matched }) => (matched !== null) === inIt);
    const matchedSides = sideEvents.flatMap(({ event, matched }) =>
      matched === null ? [] : [{ event, matched }],
    );

    const members: FileGuest[][] = Array.from({ length: households }, () => []);
    for (const guest of guests) members[guest.household]!.push(guest);
    const familyNames = members.map(householdName);

    const csv = serialiseCsv(
      [
        ...GUEST_SHEET_FIXED_HEADERS,
        ...(mainEvent === null ? [] : [mainEvent]),
        ...matchedSides.map(({ matched }) => matched),
        ...WITHJOY_SHEET_HEADERS,
      ],
      guests.map((guest, i) => [
        `wj-${guest.household + 1}`,
        familyNames[guest.household]!,
        guest.first,
        guest.last,
        ...(mainEvent === null ? [] : ["x"]),
        ...matchedSides.map(({ event }) => (guest.repliedTo.has(event) ? "x" : "")),
        guest.id,
        ...answerCells(picks.answers.get(i + 2)),
      ]),
    );

    return {
      csv,
      report: {
        kind: cols.kind,
        households,
        guests: guests.length,
        mainEvent,
        eventOptions,
        sideEvents: listed(
          [...schedule(true), ...schedule(false)].map(({ event, matched }) => ({
            name: shown(event.name),
            matched,
            replied: event.replied,
            noReply: guests.length - event.replied,
          })),
        ),
        ignored: cols.ignored,
        unnamedRows: {
          rows: unnamedRows.slice(0, MAX_LISTED),
          more: Math.max(0, unnamedRows.length - MAX_LISTED),
        },
      },
    };
  }).pipe(
    Effect.mapError(withSheet("guests")),
    Effect.tapError((e) => Effect.sync(() => metricImportParseRejected(bucketParseReason(e._tag)))),
    Effect.withSpan("cire.import.translateWithJoy"),
  );
}
