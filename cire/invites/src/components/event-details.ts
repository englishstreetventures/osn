import { isoToEpochMilliseconds } from "@shared/temporal/iso";

import { invitedMembers } from "./plus-one";
import type { EventSummary, FamilyMember } from "./types";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale} ${JSON.stringify(options)}`;
  let cached = formatters.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, cached);
  }
  return cached;
}

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** The venue's street address, trimmed, or null when unset. */
export function venueLine(event: Pick<EventSummary, "address">): string | null {
  return text(event.address);
}

/** The venue's name ("The Grounds of Alexandria"), trimmed, or null when unset. */
export function venueName(event: Pick<EventSummary, "venueName">): string | null {
  return text(event.venueName);
}

/**
 * What a map is asked to find: the address, which is the precise place, and
 * the venue's name when there is no address. Null when there is neither.
 */
export function venueQuery(event: Pick<EventSummary, "address" | "venueName">): string | null {
  return venueLine(event) ?? venueName(event);
}

/**
 * Whether the address already starts with the venue's name, as a whole word or
 * words and ignoring case: an organiser who typed the name into both, as every
 * address did before the venue name had a field of its own. Then the address
 * says it all, and the name beside it would say it twice. False when either is
 * missing.
 */
export function addressRepeatsName(event: Pick<EventSummary, "address" | "venueName">): boolean {
  const name = venueName(event);
  const address = venueLine(event);
  if (!name || !address) return false;
  return (
    address.toLowerCase().startsWith(name.toLowerCase()) &&
    !/^[\p{L}\p{N}]/u.test(address.slice(name.length))
  );
}

/**
 * The venue as one line for a calendar entry: "The Glasshouse, 12 Banksia
 * Lane". The name alone when there is no address, the address alone when
 * there is no name or when it already starts with the name
 * ({@link addressRepeatsName}), and `""` when there is neither.
 */
export function venueLocation(event: Pick<EventSummary, "address" | "venueName">): string {
  const name = venueName(event);
  const address = venueLine(event);
  if (!name) return address ?? "";
  if (!address) return name;
  return addressRepeatsName(event) ? address : `${name}, ${address}`;
}

/**
 * Format the event's calendar day in its own timezone, e.g. "Friday, 18 September 2026".
 * Reads the wall-clock day in `timezone` so a late-evening event in a +10 zone
 * never rolls back to the previous UTC day.
 */
export function formatEventDay(event: Pick<EventSummary, "startAt" | "timezone">): string {
  const start = instant(event.startAt);
  if (start === null) return "";
  return formatter("en-AU", {
    timeZone: event.timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(start);
}

function instant(iso: string): number | null {
  const at = isoToEpochMilliseconds(iso);
  return Number.isNaN(at) ? null : at;
}

function clock(at: number, timeZone: string): string {
  return formatter("en-AU", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(at);
}

function dayKey(at: number, timeZone: string): string {
  return formatter("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

function daysBetween(from: string, to: string): number {
  const midnight = (day: string) => isoToEpochMilliseconds(`${day}T00:00:00Z`);
  return Math.round((midnight(to) - midnight(from)) / 86_400_000);
}

function dayLabel(at: number, timeZone: string, withDate: boolean): string {
  const options: Intl.DateTimeFormatOptions = { timeZone, weekday: "short" };
  if (withDate) {
    options.day = "numeric";
    options.month = "short";
  }
  return formatter("en-AU", options).format(at);
}

function zoneLabel(at: number, timeZone: string): string {
  return (
    formatter("en-AU", { timeZone, timeZoneName: "short" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value ?? ""
  );
}

/** Short timezone label for the event instant, e.g. "AEST" / "GMT+10". */
export function timezoneLabel(event: Pick<EventSummary, "startAt" | "timezone">): string {
  const start = instant(event.startAt);
  return start === null ? "" : zoneLabel(start, event.timezone);
}

function zoneCity(timeZone: string): string | null {
  const parts = timeZone.split("/");
  const place = parts.at(-1);
  if (parts.length < 2 || parts[0] === "Etc" || !place) return null;
  return place.replace(/_/g, " ");
}

/**
 * The event's timezone spelt out for a guest, e.g. "AEDT (Sydney time)". An
 * abbreviation alone means nothing to a guest from elsewhere; the city says
 * whose clock it is. Just the abbreviation for a zone named after no place.
 */
export function timezoneName(event: Pick<EventSummary, "startAt" | "timezone">): string {
  const label = timezoneLabel(event);
  if (!label) return "";
  const city = zoneCity(event.timezone);
  return city ? `${label} (${city} time)` : label;
}

/**
 * Format the start–end time range in `timeZone` (the event's own unless
 * given), e.g. "4:00 pm – 10:00 pm".
 *
 * An event that ends on a later calendar day than it starts — read in that same
 * zone — names both days, "Fri 6:00 pm – Sun 11:00 am", an overnight one
 * included; a week or more apart, the dates too, since a weekday alone would
 * then name two days. `startDay` names the start's day even when the range ends
 * the same day. A missing end (the `""` no-stated-end sentinel) gives the start
 * alone, as does an end whose clock equals the start's on the same day.
 */
export function formatTimeRange(
  event: Pick<EventSummary, "startAt" | "endAt" | "timezone">,
  timeZone: string = event.timezone,
  options: { startDay?: boolean } = {},
): string {
  const start = instant(event.startAt);
  if (start === null) return "";
  const startClock = clock(start, timeZone);
  const end = instant(event.endAt);
  const days = end === null ? 0 : daysBetween(dayKey(start, timeZone), dayKey(end, timeZone));
  const withDate = days >= 7;
  const startText =
    options.startDay || days > 0
      ? `${dayLabel(start, timeZone, withDate)} ${startClock}`
      : startClock;
  if (end === null) return startText;
  const endClock = clock(end, timeZone);
  if (days > 0) return `${startText} – ${dayLabel(end, timeZone, withDate)} ${endClock}`;
  if (endClock === startClock) return startText;
  return `${startText} – ${endClock}`;
}

/**
 * The start of a Google Maps search URL, completed by an
 * `encodeURIComponent`-escaped query: the one way both {@link resolveMapsUrl}
 * and the venue row's Google Maps entry (`maps-destinations.ts`) search.
 */
export const GOOGLE_MAPS_SEARCH = "https://www.google.com/maps/search/?api=1&query=";

/**
 * Resolve a safe, always-working "open in maps" URL.
 *
 * Prefers the organiser-supplied `mapsUrl` when it is a valid http(s) link;
 * otherwise derives a Google Maps *search* URL from {@link venueQuery}. Returns
 * null only when neither a usable link nor anything to search for is
 * available, so the caller can hide the affordance rather than render a dead
 * button. What the venue row offers is `mapsDestinations`
 * (`maps-destinations.ts`), which has something in it exactly when this is not
 * null.
 */
export function resolveMapsUrl(
  event: Pick<EventSummary, "mapsUrl" | "address" | "venueName">,
): string | null {
  const direct = organiserMapsUrl(event);
  if (direct) return direct.text;

  const venue = venueQuery(event);
  if (!venue) return null;
  return `${GOOGLE_MAPS_SEARCH}${encodeURIComponent(venue)}`;
}

/**
 * The organiser's `mapsUrl`, trimmed and parsed, when it is an http(s) link:
 * the one parse {@link resolveMapsUrl} and `mapsDestinations` both read, so the
 * venue row and what it offers cannot disagree about whether there is one.
 */
export function organiserMapsUrl(
  event: Pick<EventSummary, "mapsUrl">,
): { text: string; url: URL } | null {
  const written = event.mapsUrl?.trim();
  if (!written) return null;
  try {
    const url = new URL(written);
    return url.protocol === "http:" || url.protocol === "https:" ? { text: written, url } : null;
  } catch {
    return null;
  }
}

/**
 * Resolve a Google Maps Embed API `place` URL for the event's venue, or null.
 *
 * The Embed API takes free text as its `q` query — no coordinates and no
 * geocoding — so it slots straight onto what cire already stores
 * ({@link venueQuery}: the address, else the venue's name). The result is
 * meant for an `<iframe>` `src`.
 *
 * Returns null (so the caller renders the CSS-card fallback) when:
 *  - no `key` is configured (the var is unset/blank at build time), or
 *  - there is no address or venue name to query.
 *
 * The query is the only interpolated value and is always `encodeURIComponent`-
 * escaped, so organiser-supplied text can never break out of the query string.
 * The key is referrer-restricted at the Google Maps Platform console, which is
 * what makes baking it into static HTML safe; it must never be logged.
 */
export function resolveMapsEmbedUrl(
  event: Pick<EventSummary, "address" | "venueName">,
  key: string | undefined,
): string | null {
  const trimmedKey = key?.trim();
  if (!trimmedKey) return null;

  const venue = venueQuery(event);
  if (!venue) return null;

  return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(
    trimmedKey,
  )}&q=${encodeURIComponent(venue)}`;
}

/**
 * The guest's own timezone, from the browser. Null where it cannot be read.
 * Call it after mount: the server renders in its own zone, so reading it
 * during render would make the first client render differ from the HTML.
 */
export function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * The event's times on the guest's own clock, e.g. "Fri 10:30 pm – Sat 4:30 am
 * (GMT-8)", always naming the day, since the guest's day can differ from the
 * event's. Null when that clock reads the same as the event's own (a Melbourne
 * guest at a Sydney wedding), for a zone the browser does not know, and for an
 * event with no readable start.
 */
export function guestLocalTime(
  event: Pick<EventSummary, "startAt" | "endAt" | "timezone">,
  guestZone: string,
): string | null {
  const start = instant(event.startAt);
  if (start === null) return null;
  try {
    const theirs = formatTimeRange(event, guestZone, { startDay: true });
    const ours = formatTimeRange(event, event.timezone, { startDay: true });
    if (theirs === ours) return null;
    return `${theirs} (${zoneLabel(start, guestZone)})`;
  } catch {
    return null;
  }
}

const CLOCK_TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** One run-of-show item as the payload carries it. */
interface RunOfShowItem {
  time: string;
  label: string;
}

/** One run-of-show item as the guest reads it. */
interface RunOfShowLine extends RunOfShowItem {
  /** The time on a 12-hour clock, "4:00 pm". */
  clock: string;
}

/**
 * Whether a payload's item can be shown: an object with a 24-hour `HH:MM` time
 * and a label that is not blank. The claim guard does not check the run of
 * show, so this is where a malformed item is dropped.
 */
export function isRunOfShowItem(item: unknown): item is RunOfShowItem {
  if (typeof item !== "object" || item === null) return false;
  if (!("time" in item) || typeof item.time !== "string" || !CLOCK_TIME_RE.test(item.time)) {
    return false;
  }
  return "label" in item && typeof item.label === "string" && item.label.trim().length > 0;
}

function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

function startMinutes(event: Pick<EventSummary, "startAt" | "timezone">): number | null {
  const start = instant(event.startAt);
  if (start !== null) {
    try {
      const parts = formatter("en-GB", {
        timeZone: event.timezone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(start);
      const hour = parts.find((p) => p.type === "hour")?.value;
      const minute = parts.find((p) => p.type === "minute")?.value;
      if (hour && minute) return Number(hour) * 60 + Number(minute);
    } catch {}
  }
  const stored = /T(\d{2}):(\d{2})/.exec(event.startAt);
  return stored ? Number(stored[1]) * 60 + Number(stored[2]) : null;
}

function twelveHour(time: string): string {
  const hours = Number(time.slice(0, 2));
  const suffix = hours < 12 ? "am" : "pm";
  return `${hours % 12 === 0 ? 12 : hours % 12}:${time.slice(3, 5)} ${suffix}`;
}

/**
 * The event's run of show as the guest reads it: the items that can be shown
 * ({@link isRunOfShowItem}), in time order from the event's start. A time
 * earlier on the clock than the start reads as after midnight, so a
 * reception's "12:30 am Carriages" comes last. Items at the same time keep the
 * organiser's order, which is the order they arrive in. With no start to read,
 * plain clock order.
 */
export function runOfShowLines(
  event: Pick<EventSummary, "startAt" | "timezone" | "runOfShow">,
): RunOfShowLine[] {
  if (!Array.isArray(event.runOfShow)) return [];
  const items = (event.runOfShow as unknown[]).filter(isRunOfShowItem);
  const start = startMinutes(event) ?? 0;
  const fromStart = (time: string) => (minutesOf(time) - start + 1440) % 1440;
  const ordered: { item: RunOfShowItem; at: number }[] = [];
  for (const item of items) {
    const at = fromStart(item.time);
    let i = ordered.length;
    while (i > 0 && ordered[i - 1]!.at > at) i -= 1;
    ordered.splice(i, 0, { item, at });
  }
  return ordered.map(({ item }) => ({
    time: item.time,
    label: item.label.trim(),
    clock: twelveHour(item.time),
  }));
}

/** The guest policy as one household reads it. */
interface GuestPolicyLines {
  /** The presets in words, children first. */
  presets: string[];
  note: string | null;
}

function childrenWords(policy: string | null | undefined): string | null {
  if (policy === "adults_only") return "Adults only";
  if (policy === "children_welcome") return "Children welcome";
  return null;
}

/**
 * An event's guest policy as this household reads it, or null when it has
 * nothing to say. Wording only: each member's own plus-one permission is the
 * truth, so "Plus-ones welcome" is said only to a household with a member,
 * invited to this event, who may bring one — never to one that cannot take it
 * up. "By invitation" is true for every household. A preset this build does
 * not know is left out.
 */
export function guestPolicyLines(
  event: Pick<EventSummary, "id" | "childrenPolicy" | "plusOnePolicy" | "guestPolicyNote">,
  members: readonly Pick<FamilyMember, "eventIds" | "plusOneAllowed">[] | undefined,
): GuestPolicyLines | null {
  const presets: string[] = [];
  const children = childrenWords(event.childrenPolicy);
  if (children) presets.push(children);
  if (event.plusOnePolicy === "by_invitation") presets.push("Plus-ones by invitation");
  if (
    event.plusOnePolicy === "welcome" &&
    (members ?? []).some((m) => m.plusOneAllowed === true && m.eventIds.includes(event.id))
  ) {
    presets.push("Plus-ones welcome");
  }
  const note = text(event.guestPolicyNote);
  return presets.length === 0 && note === null ? null : { presets, note };
}

/** One member of a household, as far as an invitation is concerned. */
type Invitee = Pick<FamilyMember, "firstName" | "lastName" | "eventIds" | "plusOneOf">;

/**
 * Who in the household is invited to this event, when it is not everyone, e.g.
 * "Alex and Sam". Null when every member the couple invited has the event —
 * which is what a guest assumes, so it needs no saying — and when nobody does.
 *
 * Plus-ones never decide it: a plus-one's invitations are its inviter's, so it
 * is invited wherever they are. It is still named, after the members, in the
 * household's order, so the list is everyone who can come. A first name the
 * person shares with anyone in the household — invited here or not — is given
 * with the last name, so the household can tell which of them is asked.
 */
export function invitedNames(members: readonly Invitee[], eventId: string): string | null {
  const invited = invitedMembers(members);
  if (invited.every((m) => m.eventIds.includes(eventId))) return null;
  const here = members.filter((m) => m.eventIds.includes(eventId));
  if (here.length === 0) return null;
  const first = (m: Invitee) => m.firstName.trim();
  const names = here.map((m) =>
    members.filter((other) => first(other) === first(m)).length > 1
      ? `${first(m)} ${m.lastName.trim()}`.trim()
      : first(m),
  );
  return new Intl.ListFormat("en-AU").format(names);
}
