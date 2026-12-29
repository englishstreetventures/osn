import { parseGuestEmail } from "@cire/guest-email";
import { countryCalled } from "@cire/places";
import { Effect, Data, Option, Schema, type Types } from "effect";

import { unguardCsvCell } from "../lib/csv";
import {
  isKnownTimeZone,
  parseWallTime,
  restoreEventOffset,
  stampEventOffset,
} from "../lib/event-time";
import {
  EVENT_ID_HEADER,
  EVENT_SHEET_REQUIRED_HEADERS,
  FAMILY_CODE_HEADER,
  FAMILY_SOURCE_HEADER,
  GUEST_ID_HEADER,
  GUEST_EMAIL_HEADER,
  GUEST_EMAIL_RECORD_HEADER,
  GUEST_EXTERNAL_ID_HEADER,
  GUEST_NICKNAME_HEADER,
  GUEST_SHEET_FIXED_HEADERS,
  GUEST_SOURCE_HEADER,
  WITHJOY_SHEET_HEADERS,
} from "../lib/sheet-headers";
import { bucketParseReason, metricImportParseRejected } from "../metrics";
import {
  EmailRecord,
  MAX_CELL_LENGTH,
  MAX_EVENTS,
  MAX_ROWS,
  MAX_RUN_OF_SHOW_ITEMS,
  isCityName,
} from "../schemas/import";
import type {
  DesiredFamily,
  DesiredGuest,
  EventPlace,
  ParsedEvent,
  Provenance,
  RowAnswer,
  RunOfShowItem,
} from "../schemas/import";
import {
  CHILDREN_POLICY_LABEL,
  isFormulaCell,
  isTruthy,
  normaliseName,
  nullableString,
  parseDressCodePalette,
  parseHttpUrl,
  parseRunOfShowLine,
  startsWithTwelveHourTime,
  PLUS_ONE_POLICY_LABEL,
  presetFromCell,
} from "./guest-event-validation";

/**
 * The closed set of `MalformedSpreadsheet.reason` values.
 *
 * SECURITY (reason lockdown): `reason` is surfaced to the organiser in the 422
 * body, so it MUST only ever carry STATIC string literals — NEVER interpolated
 * cell contents. Reflecting attacker-controlled spreadsheet data here would let
 * a hostile uploaded sheet inject arbitrary text into the API response. The
 * `atRow`/`atColumn` NUMBERS are safe to surface (and are); the cell CONTENTS are
 * not. Keeping `reason` a closed union (not `string`) makes it a compile error
 * for a future contributor to pass an interpolated/dynamic string — the type is
 * the enforcement mechanism, so do NOT widen it back to `string`.
 */
export type MalformedSpreadsheetReason =
  | "too many rows"
  | "too many events"
  | "cell too large"
  | "unterminated quoted cell"
  | "empty events sheet"
  | "empty guests sheet"
  | "no rows in events sheet"
  | "no rows in guests sheet"
  | "Event Name is required"
  | "Start is required"
  | "Timezone is required"
  | "Start must be an ISO-8601 timestamp"
  | "End must be an ISO-8601 timestamp"
  | "Timezone must be an IANA timezone name"
  | "Pinterest URL must be an http(s) URL"
  | "Maps URL must be an http(s) URL"
  | "Run of Show lines must start with a 24-hour time (HH:MM)"
  | "Run of Show times are 24-hour (16:00, not 4:00 pm)"
  | "Run of Show lines need a label after the time"
  | "Run of Show labels must be at most 200 characters"
  | "Run of Show holds at most 40 items"
  | "City needs a Country beside it"
  | "City must be one line of at most 120 characters, none of them hidden"
  | "Country needs a City beside it"
  | "Country must be a country's name or two-letter code"
  | "Children must be Adults only, Children welcome or blank"
  | "Plus-Ones must be By invitation, Welcome or blank"
  | "Family Name is required"
  | "Guest First Name is required"
  | "Guest Email is not a valid email address"
  | "ID must be different on every row"
  | "RSVP must end in Accept or Decline, or be blank";

/**
 * Which uploaded sheet a parse error came from. Stamped by the parser itself
 * (each one knows which it is) and surfaced in the 422 body, because "Malformed
 * spreadsheet" with two files in flight doesn't tell an organiser which file to
 * go and fix. Like the coordinates this is structural metadata, not cell content,
 * so it's safe to reflect.
 */
export type SheetKind = "events" | "guests";

export class MalformedSpreadsheet extends Data.TaggedError("MalformedSpreadsheet")<{
  /** STATIC literal only — never interpolated cell contents. See {@link MalformedSpreadsheetReason}. */
  readonly reason: MalformedSpreadsheetReason;
  /**
   * 1-indexed coordinates, ABSENT for a whole-file failure.
   *
   * Named `atRow`/`atColumn`, not `row`/`column`, because these are OPTIONAL on
   * an `Error` subclass. JavaScriptCore stamps its own `line`/`column`/
   * `sourceURL`/`originalLine`/`originalColumn` onto every `Error` instance, so a
   * plain `column?: number` that a construction site leaves unset does NOT read
   * back as `undefined` — it reads back as the THROW SITE's source column, and
   * `e.column ?? null` happily reflects it into the API body. (Verified: an
   * empty-sheet 422 returned `column: 37`.) V8/workerd has no such own property,
   * so production never saw it — but the tests run on Bun, and an organiser-facing
   * "column 37" for a whole-file failure is a defect on any runtime. Renaming out
   * of the collision removes the class rather than patching the one field.
   * `FormulaInjectionDetected` keeps `row`/`column`: they are REQUIRED there, so
   * the constructor always overwrites whatever the runtime stamped.
   */
  readonly atRow?: number;
  readonly atColumn?: number;
  readonly sheet?: SheetKind;
}> {}

export class FormulaInjectionDetected extends Data.TaggedError("FormulaInjectionDetected")<{
  readonly row: number;
  readonly column: number;
  readonly snippet: string;
  readonly sheet?: SheetKind;
}> {}

export class MissingRequiredColumn extends Data.TaggedError("MissingRequiredColumn")<{
  readonly column: string;
  readonly sheet?: SheetKind;
}> {}

export class UnmatchedEventColumn extends Data.TaggedError("UnmatchedEventColumn")<{
  readonly column: string;
  readonly sheet?: SheetKind;
}> {}

export type SpreadsheetParseError =
  | MalformedSpreadsheet
  | FormulaInjectionDetected
  | MissingRequiredColumn
  | UnmatchedEventColumn;

/** Stamps a parse error with the sheet it came from, keeping everything else. */
export function withSheet(sheet: SheetKind) {
  return (e: SpreadsheetParseError): SpreadsheetParseError => {
    switch (e._tag) {
      case "MalformedSpreadsheet":
        return new MalformedSpreadsheet({
          reason: e.reason,
          atRow: e.atRow,
          atColumn: e.atColumn,
          sheet,
        });
      case "FormulaInjectionDetected":
        return new FormulaInjectionDetected({
          row: e.row,
          column: e.column,
          snippet: e.snippet,
          sheet,
        });
      case "MissingRequiredColumn":
        return new MissingRequiredColumn({ column: e.column, sheet });
      case "UnmatchedEventColumn":
        return new UnmatchedEventColumn({ column: e.column, sheet });
    }
  };
}

function stripBom(content: string): string {
  return content.charCodeAt(0) === 0xfe_ff ? content.slice(1) : content;
}

type CsvParseResult =
  | { ok: true; rows: string[][] }
  | {
      ok: false;
      reason: Extract<
        MalformedSpreadsheetReason,
        "too many rows" | "cell too large" | "unterminated quoted cell"
      >;
      row?: number;
      column?: number;
    };

/**
 * Parse a CSV blob into a 2D array of strings. Handles quoted cells, escaped
 * quotes (`""`), multi-line cells, and CRLF/LF/CR line endings. Preserves a
 * trailing empty cell after a comma. A trailing newline does not produce an
 * extra empty row.
 *
 * Returns the raw rows; size + structural caps live in `parseCsvBounded`.
 * Existing callers can still use this for the unbounded form.
 */
export function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  const text = stripBom(content);
  const n = text.length;

  while (i < n) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < n && text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      row.push(cell);
      cell = "";
      i += 1;
      continue;
    }
    if (ch === "\r") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
      continue;
    }
    cell += ch;
    i += 1;
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

const tooManyRows = (): CsvParseResult => ({ ok: false, reason: "too many rows" });
const cellTooLarge = (): CsvParseResult => ({ ok: false, reason: "cell too large" });

const MAX_RAW_CELL_LENGTH = 2 * MAX_CELL_LENGTH;

/**
 * Bounded CSV parser. Enforces:
 *  - total rows ≤ `MAX_ROWS`
 *  - any single cell length ≤ `MAX_RAW_CELL_LENGTH`
 *  - file does not end mid-quoted-cell (`"foo` with no closing quote)
 *
 * Returns a discriminated result instead of throwing so the Effect-shaped
 * caller can map it to a tagged error.
 */
export function parseCsvBounded(content: string): CsvParseResult {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  const text = stripBom(content);
  const n = text.length;

  while (i < n) {
    if (cell.length > MAX_RAW_CELL_LENGTH) return cellTooLarge();
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < n && text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      if (cell.length > MAX_RAW_CELL_LENGTH) return cellTooLarge();
      row.push(cell);
      cell = "";
      i += 1;
      continue;
    }
    if (ch === "\r") {
      if (cell.length > MAX_RAW_CELL_LENGTH) return cellTooLarge();
      row.push(cell);
      rows.push(row);
      if (rows.length > MAX_ROWS) return tooManyRows();
      row = [];
      cell = "";
      i += text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    if (ch === "\n") {
      if (cell.length > MAX_RAW_CELL_LENGTH) return cellTooLarge();
      row.push(cell);
      rows.push(row);
      if (rows.length > MAX_ROWS) return tooManyRows();
      row = [];
      cell = "";
      i += 1;
      continue;
    }
    cell += ch;
    i += 1;
  }

  if (inQuotes) {
    return { ok: false, reason: "unterminated quoted cell" };
  }

  if (cell.length > MAX_RAW_CELL_LENGTH) return cellTooLarge();
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
    if (rows.length > MAX_ROWS) return tooManyRows();
  }

  return { ok: true, rows };
}

function detectFormulaInjection(
  rows: string[][],
  headerRowIndex: number,
): FormulaInjectionDetected | null {
  for (let r = headerRowIndex; r < rows.length; r += 1) {
    const row = rows[r]!;
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c]!;
      if (isFormulaCell(cell)) {
        return new FormulaInjectionDetected({
          row: r + 1,
          column: c + 1,
          snippet: cell.trim().slice(0, 10),
        });
      }
    }
  }
  return null;
}

const unguardRows = (rows: readonly string[][]): string[][] =>
  rows.map((row) => row.map(unguardCsvCell));

const withinCellCap = (rows: readonly string[][]): boolean =>
  rows.every((row) => row.every((cell) => cell.length <= MAX_CELL_LENGTH));

const REQUIRED_EVENT_COLUMNS = EVENT_SHEET_REQUIRED_HEADERS;

function sheetText(
  row: readonly string[],
  idxDescription: number,
  idxVenueName: number,
): Pick<ParsedEvent, "description" | "venueName"> {
  const out: Types.Mutable<Pick<ParsedEvent, "description" | "venueName">> = {};
  if (idxDescription !== -1) out.description = nullableString(row[idxDescription] ?? "") ?? "";
  if (idxVenueName !== -1) out.venueName = nullableString(row[idxVenueName] ?? "");
  return out;
}

interface DetailColumns {
  readonly city: number;
  readonly country: number;
  readonly runOfShow: number;
  readonly gettingThere: number;
  readonly children: number;
  readonly plusOnes: number;
  readonly policyNote: number;
}

type SheetDetails = Pick<
  ParsedEvent,
  "place" | "runOfShow" | "gettingThere" | "childrenPolicy" | "plusOnePolicy" | "guestPolicyNote"
>;

interface DetailRefusal {
  readonly reason: MalformedSpreadsheetReason;
  readonly column: number;
}

const RUN_OF_SHOW_REASON = {
  time: "Run of Show lines must start with a 24-hour time (HH:MM)",
  label: "Run of Show lines need a label after the time",
  long: "Run of Show labels must be at most 200 characters",
} as const satisfies Record<string, MalformedSpreadsheetReason>;

type SheetOrigin = "upload" | "stored" | "snapshot";

function sheetPlace(
  cityCell: string,
  countryCell: string,
  cols: Pick<DetailColumns, "city" | "country">,
): EventPlace | DetailRefusal | null {
  const city = nullableString(cityCell);
  const country = nullableString(countryCell);
  if (city === null && country === null) return null;
  if (country === null) return { reason: "City needs a Country beside it", column: cols.city };
  if (city === null) return { reason: "Country needs a City beside it", column: cols.country };
  if (!isCityName(city)) {
    return {
      reason: "City must be one line of at most 120 characters, none of them hidden",
      column: cols.city,
    };
  }
  const code = countryCalled(country);
  return code === null
    ? { reason: "Country must be a country's name or two-letter code", column: cols.country }
    : { city, country: code };
}

function sheetDetails(
  row: readonly string[],
  cols: DetailColumns,
  origin: SheetOrigin,
): { readonly ok: true; readonly value: SheetDetails } | ({ readonly ok: false } & DetailRefusal) {
  const snapshot = origin === "snapshot";
  const out: Types.Mutable<SheetDetails> = {};
  if (cols.city !== -1 && cols.country !== -1) {
    const place = sheetPlace(row[cols.city] ?? "", row[cols.country] ?? "", cols);
    if (place === null || !("reason" in place)) out.place = place;
    else if (origin === "upload") return { ok: false, ...place };
    else if (snapshot) out.place = null;
  }
  if (cols.runOfShow !== -1) {
    const items: RunOfShowItem[] = [];
    for (const line of (row[cols.runOfShow] ?? "").split(/\r\n|\r|\n/)) {
      if (line.trim().length === 0) continue;
      if (!snapshot && startsWithTwelveHourTime(line)) {
        return {
          ok: false,
          reason: "Run of Show times are 24-hour (16:00, not 4:00 pm)",
          column: cols.runOfShow,
        };
      }
      const parsed = parseRunOfShowLine(line);
      if (parsed.ok) items.push(parsed.item);
      else if (!snapshot) {
        return { ok: false, reason: RUN_OF_SHOW_REASON[parsed.problem], column: cols.runOfShow };
      }
    }
    if (!snapshot && items.length > MAX_RUN_OF_SHOW_ITEMS) {
      return { ok: false, reason: "Run of Show holds at most 40 items", column: cols.runOfShow };
    }
    out.runOfShow = items;
  }
  if (cols.gettingThere !== -1) out.gettingThere = nullableString(row[cols.gettingThere] ?? "");
  if (cols.policyNote !== -1) out.guestPolicyNote = nullableString(row[cols.policyNote] ?? "");
  if (cols.children !== -1) {
    const preset = presetFromCell(row[cols.children] ?? "", CHILDREN_POLICY_LABEL);
    if (preset === undefined && !snapshot) {
      return {
        ok: false,
        reason: "Children must be Adults only, Children welcome or blank",
        column: cols.children,
      };
    }
    out.childrenPolicy = preset ?? null;
  }
  if (cols.plusOnes !== -1) {
    const preset = presetFromCell(row[cols.plusOnes] ?? "", PLUS_ONE_POLICY_LABEL);
    if (preset === undefined && !snapshot) {
      return {
        ok: false,
        reason: "Plus-Ones must be By invitation, Welcome or blank",
        column: cols.plusOnes,
      };
    }
    out.plusOnePolicy = preset ?? null;
  }
  return { ok: true, value: out };
}

const HAS_OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/;

interface ParseEventsOptions {
  /**
   * The sheet is a checkpoint before-image (`stateExportService.eventsCsv(_,
   * "snapshot")`) that a revert is reading back — never an upload. Only
   * `services/revert.ts` passes it.
   *
   * A snapshot is the app's own output, and the Events page stores values an
   * upload may not carry, so the reader restores what was stored:
   *  - no row or cell cap and no formula scan (the snapshot is written without
   *    the `'` guard);
   *  - Start, End and Timezone are taken as stored. An offset stands when the
   *    zone was on it at that wall clock; any other is stamped as an upload's
   *    is. A zone that does not resolve keeps the stored value, offset and
   *    all, and on a value with no offset (a before-image written before
   *    snapshots kept offsets) it is refused, since there is no instant to
   *    restore;
   *  - a URL that is not http(s) reads as blank, and so do a City and Country
   *    that are not a good pair;
   *  - a header with no rows is an empty schedule, which is what an empty
   *    wedding saves. An upload holding one is refused, since applying it would
   *    delete every event.
   *
   * Event Name stays required, and `MAX_EVENTS` still applies.
   */
  readonly snapshot?: boolean;
  /**
   * The sheet is an upload stored earlier, which its host can no longer mend.
   * A City and Country that are not a good pair, and not two blanks, say
   * nothing about the event's place instead of refusing the sheet. An apply
   * passes it.
   */
  readonly stored?: boolean;
}

export function parseEventsCsv(
  content: string,
  options: ParseEventsOptions = {},
): Effect.Effect<ParsedEvent[], SpreadsheetParseError> {
  const snapshot = options.snapshot === true;
  const origin: SheetOrigin = snapshot ? "snapshot" : options.stored ? "stored" : "upload";
  return Effect.gen(function* () {
    const result: CsvParseResult = snapshot
      ? { ok: true, rows: parseCsv(content) }
      : parseCsvBounded(content);
    if (!result.ok) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: result.reason }));
    }
    if (result.rows.length === 0) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: "empty events sheet" }));
    }

    if (!snapshot) {
      const formula = detectFormulaInjection(result.rows, 0);
      if (formula) return yield* Effect.fail(formula);
    }
    const rows = snapshot ? result.rows : unguardRows(result.rows);
    if (!snapshot && !withinCellCap(rows)) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: "cell too large" }));
    }

    const header = rows[0]!.map((h) => h.trim());
    const headerNorm = header.map(normaliseName);
    const indexOf = (label: string) => headerNorm.indexOf(normaliseName(label));

    for (const required of REQUIRED_EVENT_COLUMNS) {
      if (indexOf(required) === -1) {
        return yield* Effect.fail(new MissingRequiredColumn({ column: required }));
      }
    }

    const isBlankRow = (row: string[]) => row.every((cell) => cell.trim().length === 0);
    if (!snapshot && rows.slice(1).every(isBlankRow)) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: "no rows in events sheet" }));
    }

    const idxName = indexOf("Event Name");
    const idxStart = indexOf("Start");
    const idxEnd = indexOf("End");
    const idxTz = indexOf("Timezone");
    const idxVenueName = indexOf("Location");
    const idxAddress = indexOf("Address");
    const idxDescription = indexOf("Description");
    const idxDressDesc = indexOf("Dress Code Description");
    const idxPalette = indexOf("Dress Code Palette");
    const idxPinterest = indexOf("Pinterest URL");
    const idxMaps = indexOf("Maps URL");
    const idxEventId = indexOf(EVENT_ID_HEADER);
    const detailColumns: DetailColumns = {
      city: indexOf("City"),
      country: indexOf("Country"),
      runOfShow: indexOf("Run of Show"),
      gettingThere: indexOf("Getting There"),
      children: indexOf("Children"),
      plusOnes: indexOf("Plus-Ones"),
      policyNote: indexOf("Guest Policy Note"),
    };

    const out: ParsedEvent[] = [];
    for (let r = 1; r < rows.length; r += 1) {
      const row = rows[r]!;
      if (isBlankRow(row)) continue;

      if (out.length === MAX_EVENTS) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({ reason: "too many events", atRow: r + 1 }),
        );
      }

      const name = (row[idxName] ?? "").trim();
      const startAt = (row[idxStart] ?? "").trim();
      const endAt = idxEnd === -1 ? "" : (row[idxEnd] ?? "").trim();
      const timezone = (row[idxTz] ?? "").trim();

      if (name.length === 0) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Event Name is required",
            atRow: r + 1,
            atColumn: idxName + 1,
          }),
        );
      }
      const details = sheetDetails(row, detailColumns, origin);
      if (!details.ok) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: details.reason,
            atRow: r + 1,
            atColumn: details.column + 1,
          }),
        );
      }
      if (snapshot) {
        const zoneKnown = isKnownTimeZone(timezone);
        if (!zoneKnown && ![startAt, endAt].every((v) => v === "" || HAS_OFFSET_RE.test(v))) {
          return yield* Effect.fail(
            new MalformedSpreadsheet({
              reason: "Timezone must be an IANA timezone name",
              atRow: r + 1,
              atColumn: idxTz + 1,
            }),
          );
        }
        const id =
          idxEventId === -1 ? undefined : (nullableString(row[idxEventId] ?? "") ?? undefined);
        const event: Types.Mutable<ParsedEvent> = {
          name,
          startAt: zoneKnown ? restoreEventOffset(startAt, timezone) : startAt,
          endAt: zoneKnown ? restoreEventOffset(endAt, timezone) : endAt,
          timezone,
          ...sheetText(row, idxDescription, idxVenueName),
          ...details.value,
          address: idxAddress === -1 ? null : nullableString(row[idxAddress] ?? ""),
          dressCodeDescription:
            idxDressDesc === -1 ? null : nullableString(row[idxDressDesc] ?? ""),
          dressCodePalette: idxPalette === -1 ? [] : parseDressCodePalette(row[idxPalette] ?? ""),
          pinterestUrl:
            idxPinterest === -1 ? null : (parseHttpUrl(row[idxPinterest] ?? "") ?? null),
          mapsUrl: idxMaps === -1 ? null : (parseHttpUrl(row[idxMaps] ?? "") ?? null),
          sortOrder: out.length,
        };
        if (id !== undefined) event.id = id;
        out.push(event);
        continue;
      }
      if (startAt.length === 0) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Start is required",
            atRow: r + 1,
            atColumn: idxStart + 1,
          }),
        );
      }
      if (timezone.length === 0) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Timezone is required",
            atRow: r + 1,
            atColumn: idxTz + 1,
          }),
        );
      }
      if (!isKnownTimeZone(timezone)) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Timezone must be an IANA timezone name",
            atRow: r + 1,
            atColumn: idxTz + 1,
          }),
        );
      }
      if (parseWallTime(startAt) === null) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Start must be an ISO-8601 timestamp",
            atRow: r + 1,
            atColumn: idxStart + 1,
          }),
        );
      }
      if (endAt.length > 0 && parseWallTime(endAt) === null) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "End must be an ISO-8601 timestamp",
            atRow: r + 1,
            atColumn: idxEnd + 1,
          }),
        );
      }

      const pinterestUrl = idxPinterest === -1 ? null : parseHttpUrl(row[idxPinterest] ?? "");
      if (pinterestUrl === undefined) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Pinterest URL must be an http(s) URL",
            atRow: r + 1,
            atColumn: idxPinterest + 1,
          }),
        );
      }
      const mapsUrl = idxMaps === -1 ? null : parseHttpUrl(row[idxMaps] ?? "");
      if (mapsUrl === undefined) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Maps URL must be an http(s) URL",
            atRow: r + 1,
            atColumn: idxMaps + 1,
          }),
        );
      }

      const id =
        idxEventId === -1 ? undefined : (nullableString(row[idxEventId] ?? "") ?? undefined);

      const event: Types.Mutable<ParsedEvent> = {
        name,
        startAt: stampEventOffset(startAt, timezone),
        endAt: stampEventOffset(endAt, timezone),
        timezone,
        ...sheetText(row, idxDescription, idxVenueName),
        ...details.value,
        address: idxAddress === -1 ? null : nullableString(row[idxAddress] ?? ""),
        dressCodeDescription: idxDressDesc === -1 ? null : nullableString(row[idxDressDesc] ?? ""),
        dressCodePalette: idxPalette === -1 ? [] : parseDressCodePalette(row[idxPalette] ?? ""),
        pinterestUrl,
        mapsUrl,
        sortOrder: out.length,
      };
      if (id !== undefined) event.id = id;
      out.push(event);
    }

    return out;
  }).pipe(
    Effect.mapError(withSheet("events")),
    Effect.tapError((e) => Effect.sync(() => metricImportParseRejected(bucketParseReason(e._tag)))),
    Effect.withSpan("cire.import.parseEvents"),
  );
}

const REQUIRED_GUEST_COLUMNS = GUEST_SHEET_FIXED_HEADERS;

interface ParseGuestsOptions {
  /**
   * The sheet is a checkpoint before-image (`stateExportService.guestsCsv(_,
   * "snapshot")`) that a revert is reading back — never an upload. Only
   * `services/revert.ts` passes it; the upload and apply paths never do.
   *
   * A snapshot is the app's own output, so it reads what the app stores rather
   * than what an upload may carry:
   *  - no row or cell cap (`parseCsv`, not `parseCsvBounded`) — the caps exist to
   *    bound an untrusted file, and a revert must not fail on a long value the
   *    editor accepted;
   *  - a household-only row (Family Name set, every guest cell and the Guest ID
   *    blank) is a household with no guests, which a guest-shaped sheet cannot
   *    otherwise describe;
   *  - a row carrying a `Guest ID` is a guest even when its first name is blank;
   *  - households are grouped by `Family ID` rather than by name, so two
   *    households with the same name stay two households;
   *  - no formula scan: the snapshot is written without the `'` guard, so a
   *    value such as `-12 Smith Street` comes back as stored;
   *  - the `Family Source` / `Guest Source` columns are read, so a row the
   *    revert re-creates keeps its provenance;
   *  - a lone `Guest Email` column beside an event of that name is the event's
   *    attendance: the sheet of a change to the events alone has no addresses;
   *  - a sheet that names nobody is an empty guest list, which is what an empty
   *    wedding saves. An upload holding one is refused, since applying it would
   *    delete every household.
   */
  readonly snapshot?: boolean;
  /**
   * The sheet is a WithJoy file as `translateWithJoy` wrote it. The server
   * alone says so, never the sheet: its last three columns are
   * {@link WITHJOY_SHEET_HEADERS} by position, every column between them and
   * the four fixed ones is an event, and households are grouped by `Family ID`,
   * so two of one name stay two. Every cap and the formula scan apply as they
   * do to an upload.
   */
  readonly withJoy?: boolean;
}

const decodeEmailRecord = Schema.decodeUnknownOption(Schema.fromJsonString(EmailRecord));

const PERSON_CELL_RE = /^(same|new) (.*)$/s;
const PLACE_CELL_RE = /^(keep|move) (.*)$/s;

function readAnswer(personCell: string, placeCell: string): RowAnswer | undefined {
  const person = PERSON_CELL_RE.exec(personCell);
  const place = PLACE_CELL_RE.exec(placeCell);
  const about = person?.[2] ?? place?.[2];
  if (about === undefined) return undefined;
  const answer: Types.Mutable<RowAnswer> = { about };
  if (person) answer.person = person[1] === "same" ? "same" : "new";
  if (place) answer.place = place[1] === "move" ? "move" : "keep";
  return answer;
}

export function parseGuestsCsv(
  content: string,
  events: readonly Pick<ParsedEvent, "name">[],
  options: ParseGuestsOptions = {},
): Effect.Effect<DesiredFamily[], SpreadsheetParseError> {
  const snapshot = options.snapshot === true;
  const withJoy = options.withJoy === true;
  return Effect.gen(function* () {
    const result: CsvParseResult = snapshot
      ? { ok: true, rows: parseCsv(content) }
      : parseCsvBounded(content);
    if (!result.ok) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: result.reason }));
    }
    if (result.rows.length === 0) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: "empty guests sheet" }));
    }

    if (!snapshot) {
      const formula = detectFormulaInjection(result.rows, 0);
      if (formula) return yield* Effect.fail(formula);
    }
    const rows = snapshot ? result.rows : unguardRows(result.rows);
    if (!snapshot && !withinCellCap(rows)) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: "cell too large" }));
    }

    const header = rows[0]!.map((h) => h.trim());
    const headerNorm = header.map(normaliseName);
    const indexOf = (label: string) => headerNorm.indexOf(normaliseName(label));

    for (const required of REQUIRED_GUEST_COLUMNS) {
      if (indexOf(required) === -1) {
        return yield* Effect.fail(new MissingRequiredColumn({ column: required }));
      }
    }
    const idxWithJoy = withJoy ? header.length - WITHJOY_SHEET_HEADERS.length : -1;
    if (withJoy) {
      for (const [i, label] of WITHJOY_SHEET_HEADERS.entries()) {
        if (headerNorm[idxWithJoy + i] !== normaliseName(label)) {
          return yield* Effect.fail(new MissingRequiredColumn({ column: label }));
        }
      }
    }

    const idxFamilyId = indexOf("Family ID");
    const idxFamilyName = indexOf("Family Name");
    const idxFirst = indexOf("Guest First Name");
    const idxLast = indexOf("Guest Last Name");
    const namesNobody = (row: string[]) =>
      [idxFamilyName, idxFirst, idxLast].every((idx) => (row[idx] ?? "").trim().length === 0);
    if (!snapshot && rows.slice(1).every(namesNobody)) {
      return yield* Effect.fail(new MalformedSpreadsheet({ reason: "no rows in guests sheet" }));
    }

    const idxNickname = withJoy ? -1 : indexOf(GUEST_NICKNAME_HEADER);
    const eventByNorm = new Map(events.map((e) => [normaliseName(e.name), e.name]));
    const emailNorm = normaliseName(GUEST_EMAIL_HEADER);
    const emailIsAttendance =
      snapshot &&
      eventByNorm.has(emailNorm) &&
      headerNorm.indexOf(emailNorm) === headerNorm.lastIndexOf(emailNorm);
    const idxEmail = withJoy || emailIsAttendance ? -1 : headerNorm.indexOf(emailNorm);
    const fixedCols = new Set([
      idxFamilyId,
      idxFamilyName,
      idxFirst,
      idxLast,
      idxNickname,
      idxEmail,
    ]);

    const fidelityCols = new Set<number>(
      withJoy ? WITHJOY_SHEET_HEADERS.map((_, i) => idxWithJoy + i) : [],
    );
    const chosenFidelityIndex = (label: string): number => {
      const norm = normaliseName(label);
      const indices: number[] = [];
      headerNorm.forEach((h, i) => {
        if (h === norm) indices.push(i);
      });
      if (indices.length === 0) return -1;
      if (eventByNorm.has(norm)) {
        return indices.length >= 2 ? indices[indices.length - 1]! : -1;
      }
      return indices[0]!;
    };
    const idxGuestId = withJoy ? -1 : chosenFidelityIndex(GUEST_ID_HEADER);
    const idxFamilyCode = withJoy ? -1 : chosenFidelityIndex(FAMILY_CODE_HEADER);
    const idxFamilySource = snapshot ? chosenFidelityIndex(FAMILY_SOURCE_HEADER) : -1;
    const idxGuestSource = snapshot ? chosenFidelityIndex(GUEST_SOURCE_HEADER) : -1;
    const idxEmailRecord = snapshot ? chosenFidelityIndex(GUEST_EMAIL_RECORD_HEADER) : -1;
    const idxExternalId = snapshot ? chosenFidelityIndex(GUEST_EXTERNAL_ID_HEADER) : -1;
    const fidelityLabels = snapshot
      ? [
          GUEST_ID_HEADER,
          FAMILY_CODE_HEADER,
          FAMILY_SOURCE_HEADER,
          GUEST_SOURCE_HEADER,
          GUEST_EMAIL_RECORD_HEADER,
          GUEST_EXTERNAL_ID_HEADER,
        ]
      : withJoy
        ? []
        : [GUEST_ID_HEADER, FAMILY_CODE_HEADER];
    for (const label of fidelityLabels) {
      const norm = normaliseName(label);
      const indices: number[] = [];
      headerNorm.forEach((h, i) => {
        if (h === norm) indices.push(i);
      });
      if (indices.length === 0) continue;
      if (eventByNorm.has(norm)) {
        if (indices.length >= 2) fidelityCols.add(indices[indices.length - 1]!);
      } else {
        for (const i of indices) fidelityCols.add(i);
      }
    }

    const honourFamilyId = idxFamilyId !== -1 && idxFamilyCode !== -1;

    const eventColumns: { idx: number; eventName: string }[] = [];
    for (let c = 0; c < header.length; c += 1) {
      if (fixedCols.has(c) || fidelityCols.has(c)) continue;
      const colHeader = header[c]!;
      if (colHeader.length === 0) continue;
      const matched = eventByNorm.get(normaliseName(colHeader));
      if (!matched) {
        return yield* Effect.fail(new UnmatchedEventColumn({ column: colHeader }));
      }
      eventColumns.push({ idx: c, eventName: matched });
    }

    const families: DesiredFamily[] = [];
    const familyByKey = new Map<string, DesiredFamily>();
    const recordAt = (idx: number, row: string[]): EmailRecord | undefined => {
      if (idx === -1) return undefined;
      const cell = (row[idx] ?? "").trim();
      if (cell.length === 0) return undefined;
      return Option.getOrUndefined(decodeEmailRecord(cell));
    };
    const provenanceAt = (idx: number, row: string[]): Provenance | undefined => {
      if (idx === -1) return undefined;
      const cell = (row[idx] ?? "").trim();
      return cell === "import" || cell === "manual" ? cell : undefined;
    };

    for (let r = 1; r < rows.length; r += 1) {
      const row = rows[r]!;
      if (namesNobody(row)) continue;
      const familyName = (row[idxFamilyName] ?? "").trim();
      const firstName = (row[idxFirst] ?? "").trim();
      const lastName = (row[idxLast] ?? "").trim();

      if (familyName.length === 0) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Family Name is required",
            atRow: r + 1,
            atColumn: idxFamilyName + 1,
          }),
        );
      }

      const eventNames: string[] = [];
      for (const { idx, eventName } of eventColumns) {
        const cell = row[idx] ?? "";
        if (isTruthy(cell)) eventNames.push(eventName);
      }

      const nickname = idxNickname === -1 ? null : nullableString(row[idxNickname] ?? "");
      let email: string | null | undefined;
      if (idxEmail !== -1) {
        const cell = (row[idxEmail] ?? "").trim();
        const address = cell.length === 0 ? null : parseGuestEmail(cell);
        if (cell.length > 0 && address === null && !snapshot) {
          return yield* Effect.fail(
            new MalformedSpreadsheet({
              reason: "Guest Email is not a valid email address",
              atRow: r + 1,
              atColumn: idxEmail + 1,
            }),
          );
        }
        email = cell.length === 0 || address !== null ? address : undefined;
      }
      const guestId =
        idxGuestId === -1 ? undefined : (nullableString(row[idxGuestId] ?? "") ?? undefined);
      const familyId = honourFamilyId
        ? (nullableString(row[idxFamilyId] ?? "") ?? undefined)
        : undefined;
      const sheetHousehold = nullableString(row[idxFamilyId] ?? "") ?? undefined;
      const publicId =
        idxFamilyCode === -1 ? undefined : (nullableString(row[idxFamilyCode] ?? "") ?? undefined);

      const householdOnly =
        snapshot &&
        guestId === undefined &&
        firstName.length === 0 &&
        lastName.length === 0 &&
        nickname === null &&
        (email === undefined || email === null) &&
        eventNames.length === 0;
      if (firstName.length === 0 && !householdOnly && !(snapshot && guestId !== undefined)) {
        return yield* Effect.fail(
          new MalformedSpreadsheet({
            reason: "Guest First Name is required",
            atRow: r + 1,
            atColumn: idxFirst + 1,
          }),
        );
      }

      const groupId = snapshot ? familyId : withJoy ? sheetHousehold : undefined;
      const key = groupId !== undefined ? `id:${groupId}` : `name:${normaliseName(familyName)}`;
      let family = familyByKey.get(key);
      if (!family) {
        const created: Types.Mutable<DesiredFamily> = {
          familyName,
          guests: [],
        };
        if (familyId !== undefined) created.id = familyId;
        if (publicId !== undefined) created.publicId = publicId;
        const familySource = provenanceAt(idxFamilySource, row);
        if (familySource !== undefined) created.source = familySource;
        family = created;
        familyByKey.set(key, family);
        families.push(family);
      }
      if (householdOnly) continue;

      const guest: Types.Mutable<DesiredGuest> = {
        firstName,
        lastName,
        nickname,
        eventNames,
      };
      if (guestId !== undefined) guest.id = guestId;
      const guestSource = provenanceAt(idxGuestSource, row);
      if (guestSource !== undefined) guest.source = guestSource;
      if (email !== undefined) guest.email = email;
      const emailRecord = recordAt(idxEmailRecord, row);
      if (emailRecord !== undefined) guest.emailRecord = emailRecord;
      const externalId = nullableString(row[withJoy ? idxWithJoy : idxExternalId] ?? "");
      if (externalId !== null) guest.externalId = externalId;
      if (withJoy) {
        guest.sheetRow = r + 1;
        const answer = readAnswer(row[idxWithJoy + 1] ?? "", row[idxWithJoy + 2] ?? "");
        if (answer !== undefined) guest.answer = answer;
      } else if (!snapshot && sheetHousehold !== undefined) {
        guest.sheetHousehold = sheetHousehold;
      }
      (family.guests as DesiredGuest[]).push(guest);
    }

    return families;
  }).pipe(
    Effect.mapError(withSheet("guests")),
    Effect.tapError((e) => Effect.sync(() => metricImportParseRejected(bucketParseReason(e._tag)))),
    Effect.withSpan("cire.import.parseGuests"),
  );
}
