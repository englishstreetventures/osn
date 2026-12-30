import { isSafeCssColor } from "@cire/theme";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";

/** Mirror of `MAX_CELL_LENGTH` in cire/api/src/schemas/import.ts — the server
 *  rejects any single field longer than this. The one hard length bound guests
 *  actually hit; there are no tighter per-field name bounds server-side, so the
 *  client must not invent stricter ones (they'd block a draft the server would
 *  accept). */
export const MAX_CELL_LENGTH = 10_000;

/** Mirror of guest-event-validation.ts `isBlank`: a required name is present iff
 *  its TRIMMED value is non-empty (leading/trailing whitespace is not a value). */
export function isBlankName(value: string): boolean {
  return value.trim().length === 0;
}

/** Mirror of guest-event-validation.ts `normaliseName`: the one canonical
 *  "same name" spelling — case + inner-whitespace folded. Used to detect the
 *  duplicate-first-name-within-a-household clash (guests) AND the
 *  duplicate-event-name clash (events) the server rejects. First name is the
 *  guest fallback match key; event name is the event fallback match key. */
export function normaliseName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

const WALL_TIME_RE =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;

export function isIsoTimestamp(value: string): boolean {
  const m = WALL_TIME_RE.exec(value.trim());
  if (!m) return false;
  return !Number.isNaN(isoToEpochMilliseconds(`${m[1]}T${m[2]}:${m[3] ?? "00"}Z`));
}

const INSTANT_OFFSET_RE = /(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/;

/** Mirror of `cire/api/src/lib/event-time.ts` `isEventInstant`, which a Start
 *  or End a schedule save sets must pass: an {@link isIsoTimestamp} value
 *  ending in a UTC offset, with no space around it. `toDesiredState` sends the
 *  value as held, so an unchanged one reaches the API as it is stored. */
export function isStoredTimestamp(value: string): boolean {
  return value === value.trim() && isIsoTimestamp(value) && INSTANT_OFFSET_RE.test(value);
}

/** Mirror of guest-event-validation.ts `parseHttpUrl` reduced to a predicate:
 *  a present URL must parse AND use the http(s) scheme (a `javascript:` href
 *  would otherwise reach the organiser UI and XSS). Blank ⇒ valid (the field is
 *  optional). The server rejects a non-http(s) value; so does this. */
export function isHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  try {
    const u = new URL(trimmed);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** A palette swatch's colour must be on the shared CSS-colour allow-list
 *  (`@cire/theme.isSafeCssColor`) — the SAME validator `@cire/api`
 *  (`schemas/invite.ts`) rejects un-listed values with at write time. The
 *  ColorPicker only ever emits `#rrggbb`, so this is defence-in-depth, but it
 *  keeps the client mirror honest against the allow-list rather than inventing
 *  a looser hex-only rule. */
export function isPaletteColorSafe(value: string): boolean {
  return isSafeCssColor(value);
}
