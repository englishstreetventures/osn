/** Required event columns, in template order — the minimum to render and order
 *  an event on the invite. */
export const EVENT_SHEET_REQUIRED_HEADERS = ["Event Name", "Start", "Timezone"] as const;

const EVENT_SHEET_OPTIONAL_HEADERS = [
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
export const EVENT_SHEET_HEADERS = [
  ...EVENT_SHEET_REQUIRED_HEADERS,
  ...EVENT_SHEET_OPTIONAL_HEADERS,
] as const;

/** The four fixed guest columns every guests sheet must start with. `Family ID`
 *  is a grouping key the parser does not interpret (grouping is by Family
 *  Name); the standard export writes sequential `fam-001` style values there,
 *  the full-fidelity export writes the internal family id. */
export const GUEST_SHEET_FIXED_HEADERS = [
  "Family ID",
  "Family Name",
  "Guest First Name",
  "Guest Last Name",
] as const;

/** Optional informal name for the single-guest greeting. */
export const GUEST_NICKNAME_HEADER = "Guest Nickname";

/**
 * Optional address for the guest's wedding email. A sheet without the column
 * leaves every stored address as it is; a blank cell clears an address the
 * hosts supplied. An address a guest gave themselves is never changed by a
 * sheet.
 */
export const GUEST_EMAIL_HEADER = "Guest Email";

/** Internal event id (events sheet, full fidelity). */
export const EVENT_ID_HEADER = "Event ID";
/** Internal guest id (guests sheet, full fidelity). */
export const GUEST_ID_HEADER = "Guest ID";
/** The family's claim code / `publicId` (guests sheet, full fidelity) — a
 *  full-fidelity download contains live invite credentials. */
export const FAMILY_CODE_HEADER = "Family Code";

/** The household's `source` (`import` / `manual`), on every guests-sheet row. */
export const FAMILY_SOURCE_HEADER = "Family Source";
/** The guest's `source` (`import` / `manual`); blank on a household-only row. */
export const GUEST_SOURCE_HEADER = "Guest Source";
/**
 * The consent record behind the row's `Guest Email`, as JSON
 * (`{source, consentAt, version, attestedBy}`), so a revert that restores an
 * address restores who supplied it and the consent it stands on. Blank when
 * the guest has no address.
 */
export const GUEST_EMAIL_RECORD_HEADER = "Guest Email Record";
/**
 * The guest's ID in the service their file came from, always the last column of
 * a before-image and only there when some guest holds one. The before-image of
 * a change to the events alone never has it, and its revert changes no guest. Any
 * other one without it was taken when nobody had an ID, so a revert to it leaves
 * none.
 */
export const GUEST_EXTERNAL_ID_HEADER = "Guest External ID";

/**
 * The last three columns of a translated WithJoy file, in order: the guest's ID
 * in WithJoy, then the couple's answers to who the guest is and where they go.
 * Read by position, and only from a sheet the server wrote: an uploaded column
 * of one of these names is an event column like any other.
 */
export const WITHJOY_SHEET_HEADERS = ["WithJoy ID", "Person", "Place"] as const;
