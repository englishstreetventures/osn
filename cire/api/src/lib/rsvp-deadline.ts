/** Zone assumed when a wedding carries a deadline date but no zone. */
export const DEFAULT_RSVP_DEADLINE_TIMEZONE = "UTC";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Canonical form of an IANA zone identifier, or `null` if this runtime's ICU
 * data can't resolve it. `Intl` accepts more than the settings schema means by
 * "IANA identifier" — `"+05:30"`, `"utc"` and `"AUSTRALIA/sydney"` all construct
 * — so a bare try/catch would let three problems through:
 *  - a FIXED-OFFSET zone never applies DST, so a deadline stored as `"+05:30"`
 *    silently drifts an hour against the organiser's real zone across a
 *    transition;
 *  - the same zone could be stored under many spellings, so equal deadlines
 *    wouldn't compare equal;
 *  - and only canonical values ever reaching the hot path is what keeps
 *    `offsetFormatter`'s cache bounded (see below).
 * Resolving through `resolvedOptions()` collapses the aliases and casing;
 * rejecting a leading `+`/`-` drops the offset forms.
 *
 * Deliberately NOT cached: it takes organiser-supplied strings at the settings
 * boundary, and caching by INPUT would let case variants of one real zone grow
 * the map without bound. It runs on a rare, owner-gated write, not a hot path.
 */
export function canonicalTimeZone(timezone: string): string | null {
  try {
    const resolved = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
    }).resolvedOptions().timeZone;
    return /^[+-]/.test(resolved) ? null : resolved;
  } catch {
    return null;
  }
}

/** Does this runtime resolve `timezone` to a real (non-offset) IANA zone? */
export function isValidTimeZone(timezone: string): boolean {
  return canonicalTimeZone(timezone) !== null;
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

function offsetFormatter(timezone: string): Intl.DateTimeFormat | null {
  const cached = offsetFormatters.get(timezone);
  if (cached) return cached;
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    offsetFormatters.set(timezone, formatter);
    return formatter;
  } catch {
    return null;
  }
}

function zoneOffsetMs(instant: number, formatter: Intl.DateTimeFormat): number {
  const parts = formatter.formatToParts(new Date(instant));

  const field = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((p) => p.type === type);
    return part ? Number(part.value) : 0;
  };

  const hour = field("hour") % 24;
  const milliseconds = ((instant % 1000) + 1000) % 1000;
  const wallClock = Date.UTC(
    field("year"),
    field("month") - 1,
    field("day"),
    hour,
    field("minute"),
    field("second"),
    milliseconds,
  );
  return wallClock - instant;
}

/**
 * Epoch ms of `YYYY-MM-DDT23:59:59.999` **in `timezone`**.
 *
 * Two passes: the first offset is read at the UTC-interpreted instant, which is
 * up to a day away from the real one and so can sample the wrong side of a DST
 * transition; re-reading the offset at the corrected instant settles it. (A
 * third pass can never differ — the correction after pass two is under an hour
 * and end-of-day is never within an hour of a transition that matters here.)
 *
 * On the two ambiguous local times DST creates, this lands on the later/earlier
 * side by however the runtime resolves the sampled offset — a sub-hour wobble
 * on the last millisecond of a day, which no RSVP deadline cares about.
 */
export function rsvpDeadlineEndsAt(date: string, timezone: string): number {
  const formatter = offsetFormatter(timezone) ?? offsetFormatter(DEFAULT_RSVP_DEADLINE_TIMEZONE)!;
  const asUtc = Date.parse(`${date}T23:59:59.999Z`);
  const firstPass = asUtc - zoneOffsetMs(asUtc, formatter);
  return asUtc - zoneOffsetMs(firstPass, formatter);
}

function isCalendarDate(date: string): boolean {
  if (!ISO_DATE.test(date)) return false;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === date;
}

function effectiveZone(timezone: string | null | undefined): string {
  return timezone && offsetFormatter(timezone) !== null ? timezone : DEFAULT_RSVP_DEADLINE_TIMEZONE;
}

/** A wedding's deadline, resolved to one instant and one open/closed answer. */
interface ResolvedRsvpDeadline {
  /** Date-only ISO (`YYYY-MM-DD`) exactly as stored. */
  date: string;
  /** The zone actually applied — the stored one, or UTC when it was absent. */
  timezone: string;
  /** ISO instant the invite locks: the last millisecond of `date` in `timezone`. */
  closesAt: string;
  /** `now` is past `closesAt`. */
  closed: boolean;
}

/**
 * Resolve a wedding's stored deadline columns. `null` (no date, or a
 * malformed one) means NO deadline — RSVPs stay open forever, which is what
 * every wedding created before this feature reads as.
 *
 * A stored date that isn't a real calendar date, or a zone this runtime can't
 * resolve, degrades rather than throws: the write path validates both, so
 * reaching either branch means data written by an older/other client. Failing
 * open on a bad date (no deadline) and on UTC for a bad zone keeps a data
 * problem from locking guests out of an invite.
 */
export function resolveRsvpDeadline(
  date: string | null | undefined,
  timezone: string | null | undefined,
  now: Date,
): ResolvedRsvpDeadline | null {
  if (!date || !isCalendarDate(date)) return null;

  const zone = effectiveZone(timezone);
  const endsAt = rsvpDeadlineEndsAt(date, zone);

  return {
    date,
    timezone: zone,
    closesAt: new Date(endsAt).toISOString(),
    closed: now.getTime() > endsAt,
  };
}

/**
 * The write gates' predicate: are RSVPs closed right now?
 *
 * Computes the instant directly instead of going through
 * `resolveRsvpDeadline`, whose `closesAt` string this caller never reads — a
 * `Date` allocation and an ISO serialisation per RSVP submit, for nothing.
 * Both still route through the same `rsvpDeadlineEndsAt`, so the
 * server's 403 and the claim payload's `closesAt` cannot drift apart.
 */
export function isRsvpClosed(
  date: string | null | undefined,
  timezone: string | null | undefined,
  now: Date,
): boolean {
  if (!date || !isCalendarDate(date)) return false;
  return now.getTime() > rsvpDeadlineEndsAt(date, effectiveZone(timezone));
}
