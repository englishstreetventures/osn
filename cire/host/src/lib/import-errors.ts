import { TOO_MANY_CHANGES } from "./change-limit";
import { isPaidTier, TIER_LABEL } from "./tiers";

/** The `sheet` discriminator the API stamps on a parse error. */
export type SheetKind = "events" | "guests";

/**
 * The JSON body of a failed import request.
 *
 * `column` is deliberately loose: for `Missing required column` / `Unmatched
 * event column` it is the header LABEL (a string), and for the positional
 * failures it is a 1-indexed column NUMBER. Callers dispatch on `error` first,
 * so each branch knows which it is holding.
 */
export interface ImportErrorBody {
  error?: string;
  reason?: string;
  row?: number | null;
  column?: number | string | null;
  sheet?: SheetKind | null;
  /** Capacity (402) detail: the wedding's guest ceiling and the count the
   *  change would reach. */
  limit?: number;
  current?: number;
  /** Capacity (402) detail: the lowest tier whose ceiling holds the change, or
   *  `null` when no tier's does. Unvalidated, like the rest of the body. */
  tier?: string | null;
}

const SHEET_LABEL = {
  events: "your events sheet",
  guests: "your guests sheet",
} satisfies Record<SheetKind, string>;

function sheetLabel(sheet: SheetKind | null | undefined): string | null {
  return sheet === "events" || sheet === "guests" ? SHEET_LABEL[sheet] : null;
}

function locate(body: ImportErrorBody): string | null {
  const parts: string[] = [];
  const sheet = sheetLabel(body.sheet);
  if (sheet) parts.push(`In ${sheet}`);
  if (typeof body.row === "number") parts.push(`row ${body.row}`);
  if (typeof body.column === "number") parts.push(`column ${body.column}`);
  if (parts.length === 0) return null;
  return parts.join(", ");
}

function at(body: ImportErrorBody, detail: string): string {
  const where = locate(body);
  return where ? `${where} — ${detail}` : detail;
}

/** Where the change the guest cap refused came from: a sheet upload or an
 *  editor save. */
type CapacitySource = "import" | "editor";

interface CapacityCopy {
  change: string;
  trim: string;
  spent: string;
}

const CAPACITY_COPY = {
  import: {
    change: "This import",
    trim: "remove some guests from the sheet",
    spent:
      "Some of it may already be saved, so press Preview to compare your sheet with the guest list as it is now.",
  },
  editor: {
    change: "These changes",
    trim: "remove some guests",
    spent: "Some of them may already be saved, so reload before you save again.",
  },
} satisfies Record<CapacitySource, CapacityCopy>;

/**
 * The guest-cap 402, in the words of the door the change came through. Names
 * the tier that would hold the change when the API said which one, and says
 * plainly when none would — "upgrade" is no advice past the largest plan's
 * ceiling. A refusal while the change was writing (`reason: "head_moved"`)
 * adds that part of it may be saved, since its preview can no longer apply.
 */
export function capacityMessage(body: ImportErrorBody, source: CapacitySource): string {
  const copy = CAPACITY_COPY[source];
  const detail = capacityDetail(body, copy);
  return body.reason === "head_moved" ? `${detail} ${copy.spent}` : detail;
}

function capacityDetail(body: ImportErrorBody, { change, trim }: CapacityCopy): string {
  if (typeof body.limit !== "number") {
    return `${change} would take you past your plan's guest limit.`;
  }
  const past = `${change} would take you past your plan's limit of ${body.limit} guests.`;
  if (isPaidTier(body.tier)) {
    return `${past} ${capitalise(trim)}, or upgrade to ${TIER_LABEL[body.tier]}.`;
  }
  if (body.tier === null) {
    return `${past} No plan holds that many, so ${trim}.`;
  }
  return `${past} ${capitalise(trim)}, or upgrade your plan.`;
}

function malformedDetail(body: ImportErrorBody): string {
  const sheet = sheetLabel(body.sheet) ?? "that sheet";
  switch (body.reason) {
    case "too many rows":
      return `${capitalise(sheet)} has more than 5,000 rows, which is the most one import can carry.`;
    case "too many events":
      return at(body, "a schedule can hold at most 200 events. This row is the first one over.");
    case "cell too large":
      return at(
        body,
        "this cell is longer than 10,000 characters. That's usually an accidental paste of a whole document into one cell.",
      );
    case "unterminated quoted cell":
      return `A quoted cell in ${sheet} is never closed — there's an odd number of " marks in the file, so everything after it reads as one giant cell. This normally comes from a stray quote inside an address or a dress-code note. Re-saving the file from your spreadsheet app (rather than editing it as text) will fix the quoting for you.`;
    case "empty events sheet":
    case "empty guests sheet":
      return "That file is empty. Check you picked the right file — it needs a header row and at least one row under it.";
    case "no rows in events sheet":
    case "no rows in guests sheet":
      return "That file has no rows under its header. Check you picked the right file.";

    case "Event Name is required":
    case "Start is required":
    case "Timezone is required":
    case "Family Name is required":
    case "Guest First Name is required":
      return at(
        body,
        `${body.reason.replace(" is required", "")} can't be blank. If this looks like a leftover empty row, delete the whole row — a row is only skipped when every single cell in it is empty.`,
      );

    case "Guest Email is not a valid email address":
      return at(
        body,
        "Guest Email must be one email address, like name@example.com, with no spaces, accented letters or stray dots — not a name, a list of addresses, or a note. Leave the cell blank for a guest with no address.",
      );

    case "Start must be an ISO-8601 timestamp":
    case "End must be an ISO-8601 timestamp":
      return at(
        body,
        `${body.reason.startsWith("Start") ? "Start" : "End"} must look like 2026-11-14T15:00 — the date, then a T, then the local time. There's no UTC offset to work out: the Timezone column next to it says which clock that time is on. Watch out for spreadsheet apps: opening the file in Excel, Numbers or Sheets can silently rewrite that cell as something like 14/11/2026 15:00. Format the column as plain text before typing the value, or retype it after.`,
      );

    case "Timezone must be an IANA timezone name":
      return at(
        body,
        `Timezone must be an IANA zone name like Australia/Sydney, Asia/Kolkata or Europe/London — Region/City, as in the Time zone list of an event on the Events page. Abbreviations ("AEST"), country names and raw offsets ("+11:00") aren't zones: an offset can't know about daylight saving, so it would be an hour out for half the year.`,
      );

    case "Pinterest URL must be an http(s) URL":
    case "Maps URL must be an http(s) URL":
      return at(
        body,
        `${body.reason.startsWith("Pinterest") ? "Pinterest URL" : "Maps URL"} must be a full link starting with https:// — paste the whole address out of your browser's address bar. Leave the cell blank if you don't have one.`,
      );

    case "City needs a Country beside it":
    case "Country needs a City beside it":
      return at(body, `${body.reason}. Fill in both, or leave both blank.`);

    case "City must be one line of at most 120 characters, none of them hidden":
      return at(
        body,
        "City must be one line of at most 120 characters. If yours is, it holds a character you can't see: type the name again instead of pasting it.",
      );

    case "Country must be a country's name or two-letter code":
      return at(
        body,
        "Country must be a country's name, like India or United Kingdom, or its two-letter code, like IN. Leave City and Country both blank for an event with no city.",
      );

    case "ID must be different on every row":
      return at(
        body,
        "this ID is on an earlier row too. WithJoy's ID column gives each guest an ID of their own, so one of the two rows was probably copied. Clear the ID on the copied row, then upload the file again.",
      );

    case "RSVP must end in Accept or Decline, or be blank":
      return at(
        body,
        "Cire can't read this reply. A cell in WithJoy's RSVP columns ends in Accept or Decline, or is blank for a guest who hasn't replied. Correct the cell, then upload the file again.",
      );

    default:
      return at(body, body.reason ?? "that sheet couldn't be read.");
  }
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The organiser-facing message for a failed preview/apply. Falls back to the
 * API's own `error` string (then to the status code) for anything unrecognised,
 * so a new server-side failure is never rendered as an empty box.
 */
export function formatImportError(status: number, body: ImportErrorBody): string {
  switch (body.error) {
    case "Malformed spreadsheet":
      return malformedDetail(body);

    case "Missing required column": {
      const sheet = sheetLabel(body.sheet) ?? "your sheet";
      return `${capitalise(sheet)} has no "${String(body.column)}" column. The header row has to be the very first row of the file, with the column names spelled as in the template — download the template above to compare.`;
    }

    case "Unmatched event column": {
      const sheet = sheetLabel(body.sheet) ?? "your guests sheet";
      return `"${String(body.column)}" in ${sheet} doesn't match any of your events. Every column after the fixed ones is read as an event's attendance column, so its heading has to be an event name exactly. If this is a new event, add it first — upload your events sheet, or add it on the Events tab — then upload your guests.`;
    }

    case "Formula-injection guard tripped":
      return at(
        body,
        "this cell starts with =, +, - or @. Spreadsheet apps treat those as the start of a formula, so Cire won't accept them. Edit the cell so it begins with something else.",
      );

    case "payment_required":
      return capacityMessage(body, "import");
  }

  if (status === 413) {
    return "That upload is too large — the limit is 1 MB per import. If your guest list is genuinely that big, split it into two uploads.";
  }
  if (status === 429) return TOO_MANY_CHANGES;
  if (body.reason === "preview_expired") {
    return "This preview has expired. Press Preview to upload your sheet again.";
  }
  if (body.reason === "answers_missing") {
    return "Cire has a question about a guest in this file. Press Preview, answer it, then apply.";
  }
  if (status === 409 && body.error?.startsWith("State changed")) {
    return "Someone else changed this wedding while you were previewing. Press Preview again to see a fresh diff before applying.";
  }

  return body.error ?? `Request failed (${status})`;
}
