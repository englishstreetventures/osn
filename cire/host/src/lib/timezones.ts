/**
 * Resolve a zone to its canonical IANA spelling, or null when this runtime's tz
 * data can't take it. A client-side twin of `canonicalTimeZone` in
 * `cire/api/src/lib/rsvp-deadline.ts` — same rules, same reasons, duplicated
 * only because that module is server-side Effect code.
 *
 * `Intl` accepts considerably more than "an IANA identifier": `"+05:30"`,
 * `"utc"` and `"AUSTRALIA/sydney"` all construct successfully. Waving those
 * through costs three things:
 *  - a FIXED-OFFSET zone never applies DST, so `zoneOffset("+10:00", …)` would
 *    return a DST-blind `+10:00` all year — silently reinstating, for imported
 *    data, the exact bug that removing the offset picker was meant to end;
 *  - one real zone under many spellings compares unequal to itself;
 *  - and it is what keeps the formatter caches below BOUNDED. They key on the
 *    canonical form precisely because there are unboundedly many spellings of
 *    a zone that `Intl` will happily resolve, and `event.timezone` is not
 *    canonicalised anywhere upstream (both API front doors check that a zone
 *    they set resolves, and store it as sent).
 *
 * Deliberately NOT cached itself: it takes arbitrary strings, so caching by
 * INPUT would reintroduce the unbounded growth it exists to prevent.
 * {@link isKnownTimeZone} remembers successes only.
 */
export function canonicalTimeZone(zone: string): string | null {
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions()
      .timeZone;
    return /^[+-]/.test(resolved) ? null : resolved;
  } catch {
    return null;
  }
}

const MAX_ZONE_NAME_LENGTH = 64;

const knownZones = new Set<string>();

/**
 * Whether {@link canonicalTimeZone} resolves `zone`, remembered across calls:
 * the draft check asks on every edit. The browser-side twin of the API's
 * `isKnownTimeZone` (`cire/api/src/lib/event-time.ts`), with the same key.
 *
 * Only successes are kept. `Intl` matches zone names ASCII-case-insensitively,
 * so keying on the name with its ASCII letters lower-cased gives every casing
 * of a zone one entry, and the set holds at most the real zone names. ASCII
 * only, never `toLowerCase()`: that maps the Kelvin sign (U+212A) to `k`, so a
 * spelling `Intl` refuses would read a real zone's entry. A name too long to be
 * a zone is refused before any lookup.
 */
export function isKnownTimeZone(zone: string): boolean {
  if (zone.length > MAX_ZONE_NAME_LENGTH) return false;
  const key = zone.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (knownZones.has(key)) return true;
  if (canonicalTimeZone(zone) === null) return false;
  knownZones.add(key);
  return true;
}

let ownZone: string | null = null;

export function browserTimeZone(): string {
  if (ownZone !== null) return ownZone;
  try {
    ownZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    ownZone = "UTC";
  }
  return ownZone;
}

const zoneNameFormatters = new Map<string, Intl.DateTimeFormat>();

function zoneNameFormatter(canonical: string): Intl.DateTimeFormat | null {
  const cached = zoneNameFormatters.get(canonical);
  if (cached) return cached;
  try {
    const formatter = new Intl.DateTimeFormat("en-AU", {
      timeZone: canonical,
      timeZoneName: "short",
    });
    zoneNameFormatters.set(canonical, formatter);
    return formatter;
  } catch {
    return null;
  }
}

/** "Australia/Sydney" → "Australia/Sydney (AEST)" where the runtime can name
 *  the abbreviation, so the hint says something an organiser recognises. A zone
 *  this runtime can't resolve is returned verbatim — the hint still names what
 *  is stored, which is what an organiser looking at an imported value needs. */
export function describeTimeZone(zone: string, on: string | null): string {
  const at = on ? new Date(`${on}T12:00:00Z`) : new Date();
  if (Number.isNaN(at.getTime())) return zone;
  const canonical = canonicalTimeZone(zone);
  if (canonical === null) return zone;
  const short = zoneNameFormatter(canonical)
    ?.formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  return short && short !== zone ? `${zone} (${short})` : zone;
}

function zonePart(
  locale: string,
  zone: string,
  timeZoneName: "shortGeneric" | "shortOffset",
  at: Date,
): string | null {
  const canonical = canonicalTimeZone(zone);
  if (canonical === null) return null;
  return (
    new Intl.DateTimeFormat(locale, { timeZone: canonical, timeZoneName })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")?.value ?? null
  );
}

/**
 * "India time" for `Asia/Kolkata` and "Chicago time" for `America/Chicago`: a
 * zone by the country it covers, or its city where the country has several. A
 * zone this browser cannot resolve is its own name. In British English, since
 * the Australian names of its own zones are only letters ("AEDT").
 */
export function zoneWords(zone: string): string {
  const name = zonePart("en-GB", zone, "shortGeneric", new Date());
  return name === null ? zone : name.replace(/ Time$/, " time");
}

/** {@link zoneWords} with the offset it is on: "India time (GMT+5:30)". The
 *  offset is the one on the day `on` (`YYYY-MM-DD`), or today's for null. */
export function zoneWordsOn(zone: string, on: string | null): string {
  const at = on ? new Date(`${on}T12:00:00Z`) : new Date();
  const offset = zonePart("en-GB", zone, "shortOffset", at);
  return offset === null ? zoneWords(zone) : `${zoneWords(zone)} (${offset})`;
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

function offsetFormatter(canonical: string): Intl.DateTimeFormat | null {
  const cached = offsetFormatters.get(canonical);
  if (cached) return cached;
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: canonical,
      timeZoneName: "longOffset",
    });
    offsetFormatters.set(canonical, formatter);
    return formatter;
  } catch {
    return null;
  }
}

function offsetMinutesAt(canonical: string, at: Date): number | null {
  const name = offsetFormatter(canonical)
    ?.formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  if (!name) return null;
  if (name === "GMT" || name === "UTC") return 0;
  const m = /^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(name);
  if (!m) return null;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === "-" ? -minutes : minutes;
}

function formatOffsetMinutes(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

const DAY_MS = 86_400_000;

/**
 * The UTC offset (`+HH:MM` / `-HH:MM`) that `zone` is on for the WALL-CLOCK
 * `date` (`YYYY-MM-DD`) + `time` (`HH:MM`) given — the answer to "the ceremony
 * is at 3pm in Sydney on 14 November; what offset does that timestamp carry?".
 * Returns null when the date/time is incomplete, or when the zone is not a real
 * IANA zone — INCLUDING a fixed-offset pseudo-zone like `"+10:00"`, which would
 * otherwise answer with a DST-blind constant and reinstate the very bug the
 * offset picker's removal was meant to end. The caller keeps whatever offset
 * the stored value already had in that case.
 *
 * On the two nights a year the clocks change, the wall clock can name two
 * moments or none. The answer is the one the server gives (`zoneOffsetAt` in
 * `cire/api/src/lib/event-time.ts`), which is Temporal's `compatible`:
 *  - an hour the clocks REPEAT is its first pass;
 *  - an hour they SKIP moves forward by the length of the gap, so the offset is
 *    the one before the change.
 * So the offset a day earlier is tried first, then the one a day later, and
 * the earlier stands when the zone was on neither at that wall clock. No
 * Temporal here: it would put a polyfill in the browser's bundle.
 */
export function zoneOffset(zone: string, date: string, time: string): string | null {
  const canonical = canonicalTimeZone(zone);
  if (canonical === null) return null;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const t = /^(\d{2}):(\d{2})/.exec(time.trim());
  if (!d || !t) return null;
  const naive = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  if (Number.isNaN(naive)) return null;
  const isOn = (offset: number) =>
    offsetMinutesAt(canonical, new Date(naive - offset * 60_000)) === offset;
  const before = offsetMinutesAt(canonical, new Date(naive - DAY_MS));
  if (before !== null && isOn(before)) return formatOffsetMinutes(before);
  const after = offsetMinutesAt(canonical, new Date(naive + DAY_MS));
  const offset = after !== null && isOn(after) ? after : before;
  return offset === null ? null : formatOffsetMinutes(offset);
}

const FALLBACK_ZONES = [
  "Pacific/Auckland",
  "Australia/Sydney",
  "Australia/Brisbane",
  "Australia/Adelaide",
  "Australia/Perth",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Asia/Jakarta",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "UTC",
] as const;

let supportedZones: Set<string> | null = null;

function allZones(): Set<string> {
  if (supportedZones) return supportedZones;
  const supportedValuesOf = (Intl as { supportedValuesOf?: (key: string) => string[] })
    .supportedValuesOf;
  let zones: string[] = [];
  try {
    zones = supportedValuesOf?.("timeZone") ?? [];
  } catch {
    zones = [];
  }
  supportedZones = new Set(zones.length > 0 ? zones : FALLBACK_ZONES);
  return supportedZones;
}

/** One `<optgroup>` of the timezone dropdown. */
interface TimeZoneGroup {
  label: string;
  zones: string[];
}

const UNGROUPED_LABEL = "UTC";

let groupedZones: TimeZoneGroup[] | null = null;

function allGroups(): TimeZoneGroup[] {
  if (groupedZones) return groupedZones;
  const groups = new Map<string, string[]>();
  for (const zone of allZones()) {
    const slash = zone.indexOf("/");
    const label = slash === -1 ? UNGROUPED_LABEL : zone.slice(0, slash).replaceAll("_", " ");
    const list = groups.get(label);
    if (list) list.push(zone);
    else groups.set(label, [zone]);
  }
  groupedZones = Array.from(groups, ([label, list]) => ({
    label,
    zones: list.toSorted((a, b) => a.localeCompare(b)),
  })).toSorted((a, b) => a.label.localeCompare(b.label));
  return groupedZones;
}

/**
 * The dropdown's options, grouped by region so a several-hundred-entry list
 * stays navigable. `current` (the value already on the record) is always
 * present even when the runtime doesn't know it — an imported wedding may carry
 * a zone this browser's tz database has since renamed, and a `<select>` whose
 * value isn't in its options silently shows the FIRST option instead, which
 * would look like the portal quietly moved the wedding to another continent.
 * It leads the list, under a "Current" heading, when it isn't a known zone.
 *
 * A BLANK current value is not handled here, deliberately: there is no zone to
 * list, and inventing one would be the same lie in the other direction. The
 * caller renders an explicit empty option instead — see `EventsEditor`.
 */
export function timeZoneGroups(current?: string | null): TimeZoneGroup[] {
  const ordered = allGroups();
  const value = current?.trim();
  if (value && !allZones().has(value)) {
    return [{ label: "Current", zones: [value] }, ...ordered];
  }
  return ordered;
}
