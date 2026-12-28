/**
 * Required event columns, in parser order. MUST match `REQUIRED_EVENT_COLUMNS`
 * in `cire/api/src/services/spreadsheet.ts` — the minimum to render and order
 * an event on the invite.
 */
export const EVENT_REQUIRED_HEADERS = ["Event Name", "Start", "Timezone"] as const;

/**
 * Optional event columns, exact labels the parser looks up. `End` may be blank
 * (or omitted) for an open-ended event, and like `Start` is a local wall-clock
 * time read against the row's `Timezone`; `Location` is the venue's name, shown
 * above the `Address`; `City` is the nearest town and `Country` its country, by
 * name or two-letter code, and a row has both or neither; `Description` is the
 * event's About text. `Run of Show`
 * holds one `HH:MM name` line per item, the time on a 24-hour clock in the
 * event's zone; `Children` is "Adults only" or "Children welcome" and
 * `Plus-Ones` "By invitation" or "Welcome", blank meaning not stated. A sheet
 * that leaves out `Location`, `Description` or any column from `Run of Show`
 * on keeps what is stored for it, and one with only one of `City` and `Country`
 * keeps the stored pair.
 */
export const EVENT_OPTIONAL_HEADERS = [
  "End",
  "Location",
  "Address",
  "City",
  "Country",
  "Description",
  "Dress Code Description",
  "Dress Code Palette",
  "Pinterest URL",
  "Maps URL",
  "Run of Show",
  "Getting There",
  "Children",
  "Plus-Ones",
  "Guest Policy Note",
] as const;

/** Full events header row = required, then optional. */
export const EVENT_TEMPLATE_HEADERS = [
  ...EVENT_REQUIRED_HEADERS,
  ...EVENT_OPTIONAL_HEADERS,
] as const;

/** The four fixed guest columns every guests sheet must start with. */
export const GUEST_TEMPLATE_FIXED_HEADERS = [
  "Family ID",
  "Family Name",
  "Guest First Name",
  "Guest Last Name",
] as const;

/**
 * Optional guest columns. `Guest Nickname` personalises the greeting for a
 * one-guest code ("Dear {nickname}" instead of their first name); it's ignored
 * for multi-guest households. `Guest Email` is the guest's address for wedding
 * email: applying a sheet that adds or changes one asks the organiser to
 * confirm the guest agreed, and a sheet never changes an address a guest gave
 * themselves. Both are safe to omit entirely: a sheet without `Guest Email`
 * leaves every address as it is.
 */
export const GUEST_OPTIONAL_HEADERS = ["Guest Nickname", "Guest Email"] as const;

/**
 * Placeholder event columns in the guests template. The organiser MUST rename
 * these to match their real event names (the parser matches each guest event
 * column against an already-imported event, case/space-insensitively).
 */
export const GUEST_TEMPLATE_EXAMPLE_EVENTS = ["Ceremony", "Reception"] as const;

function csvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

// WARNING: toCsv leaves formula cells (=, +, -, @) live; give it code-authored text only.
function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(csvField).join(",")).join("\r\n");
}

/**
 * Events starter CSV: header row + two illustrative rows showing the LOCAL
 * Start (and optional End — the second row leaves it blank for an open-ended
 * event), an IANA Timezone, a venue name, a quoted multi-part Address, a city
 * and its country, a description, the `Name:#hex|Name:#hex` dress-code palette format the parser
 * splits on, a run of show (one `HH:MM name` line per item), getting-there
 * notes, and a guest policy's presets and note.
 *
 * Start/End are wall-clock times — `YYYY-MM-DDTHH:MM`, NO UTC offset. The
 * Timezone column says which clock they are on, and the offset the stored
 * timestamp ends up carrying is derived from that zone (DST and all) by
 * `cire/api/src/lib/event-time.ts`. This is the same thing the events editor's
 * drawer asks for — a date, a time, a zone — so a sheet and the editor describe
 * an event identically. Asking for the offset as well only ever created a way
 * for the two to disagree: "+10:00" is right for Sydney in July and wrong for
 * Sydney in November, and nothing could catch it.
 */
export function buildEventsTemplateCsv(): string {
  const rows: string[][] = [
    [...EVENT_TEMPLATE_HEADERS],
    [
      "Ceremony",
      "2026-11-14T15:00",
      "Australia/Sydney",
      "2026-11-14T16:00",
      "St Mary's Cathedral",
      "St Marys Rd, Sydney NSW 2000, Australia",
      "Sydney",
      "Australia",
      "The service begins at 3 pm sharp. Please be seated by 2:45.",
      "Formal — suits and cocktail dresses",
      "Blush:#f4c2c2|Sage:#b2ac88",
      "https://pinterest.com/example/ceremony",
      "https://maps.google.com/?q=St+Marys+Cathedral+Sydney",
      "15:00 Processional\n15:20 Vows\n15:45 Signing of the register",
      "Street parking on St Marys Rd. St James station is a five-minute walk.",
      "Children welcome",
      "By invitation",
      "",
    ],
    [
      "Reception",
      "2026-11-14T18:00",
      "Australia/Sydney",
      "",
      "The Grounds of Alexandria",
      "7A/2 Huntley St, Alexandria NSW 2015, Australia",
      "Sydney",
      "Australia",
      "Dinner, speeches and dancing until late.",
      "Black tie",
      "Midnight:#191970|Gold:#d4af37",
      "https://pinterest.com/example/reception",
      "https://maps.google.com/?q=The+Grounds+of+Alexandria",
      "18:00 Canapés\n19:30 Dinner\n21:00 Speeches\n00:30 Carriages",
      "",
      "Adults only",
      "",
      "Babes in arms are welcome.",
    ],
  ];
  return toCsv(rows);
}

/**
 * Guests starter CSV: the four fixed columns + one placeholder column per
 * example event. Two guests share a Family ID (so they group into one
 * household), and a parser-truthy `x` marks invitations.
 */
export function buildGuestsTemplateCsv(): string {
  const rows: string[][] = [
    [...GUEST_TEMPLATE_FIXED_HEADERS, ...GUEST_OPTIONAL_HEADERS, ...GUEST_TEMPLATE_EXAMPLE_EVENTS],
    ["fam-001", "Nguyen", "An", "Nguyen", "", "", "x", "x"],
    ["fam-001", "Nguyen", "Binh", "Nguyen", "", "", "x", ""],
    ["fam-002", "Okafor", "Chidi", "Okafor", "Chi", "", "", "yes"],
  ];
  return toCsv(rows);
}
