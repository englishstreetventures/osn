import { Temporal } from "@shared/temporal";

import { isCalendarDay } from "./calendar-day";

/** Zone assumed when a wedding carries a deadline date but no zone. */
export const DEFAULT_RSVP_DEADLINE_TIMEZONE = "UTC";

/**
 * Canonical form of an IANA zone identifier, or `null` if this runtime's ICU
 * data can't resolve it. `Intl` accepts more than the settings schema means by
 * "IANA identifier" — `"+05:30"`, `"utc"` and `"AUSTRALIA/sydney"` all construct
 * — so a bare try/catch would let two problems through:
 *  - a FIXED-OFFSET zone never applies DST, so a deadline stored as `"+05:30"`
 *    silently drifts an hour against the organiser's real zone across a
 *    transition;
 *  - and the same zone could be stored under many spellings, so equal deadlines
 *    wouldn't compare equal.
 * Resolving through `resolvedOptions()` collapses the aliases and casing;
 * rejecting a leading `+`/`-` drops the offset forms. The name must resolve in
 * `Temporal` too, which does every sum on it: workerd's `Intl` knows a few,
 * `Factory` among them, that its `Temporal` throws on.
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
    if (/^[+-]/.test(resolved)) return null;
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(resolved);
    return resolved;
  } catch {
    return null;
  }
}

/** Does this runtime resolve `timezone` to a real (non-offset) IANA zone? */
export function isValidTimeZone(timezone: string): boolean {
  return canonicalTimeZone(timezone) !== null;
}

function effectiveZone(timezone: string | null | undefined): string {
  if (!timezone) return DEFAULT_RSVP_DEADLINE_TIMEZONE;
  try {
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(timezone);
    return timezone;
  } catch {
    return DEFAULT_RSVP_DEADLINE_TIMEZONE;
  }
}

/**
 * The last millisecond of the calendar day `date` in `timezone`, a zone the
 * runtime knows: the start of the next day less one. That holds on the nights
 * the clocks change at midnight too, when the day's last hour comes twice or
 * the next day starts at one.
 */
export function rsvpDeadlineEndsAt(date: string, timezone: string): Temporal.Instant {
  return Temporal.PlainDate.from(date)
    .add({ days: 1 })
    .toZonedDateTime(timezone)
    .toInstant()
    .subtract({ milliseconds: 1 });
}

const isPast = (endsAt: Temporal.Instant, now: Temporal.Instant): boolean =>
  now.epochMilliseconds > endsAt.epochMilliseconds;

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
  now: Temporal.Instant,
): ResolvedRsvpDeadline | null {
  if (!date || !isCalendarDay(date)) return null;

  const zone = effectiveZone(timezone);
  const endsAt = rsvpDeadlineEndsAt(date, zone);

  return {
    date,
    timezone: zone,
    closesAt: endsAt.toString(),
    closed: isPast(endsAt, now),
  };
}

/**
 * The write gates' predicate: are RSVPs closed right now?
 *
 * Computes the instant directly instead of going through
 * `resolveRsvpDeadline`, whose `closesAt` string this caller never reads. Both
 * still route through the same `rsvpDeadlineEndsAt`, so the
 * server's 403 and the claim payload's `closesAt` cannot drift apart.
 */
export function isRsvpClosed(
  date: string | null | undefined,
  timezone: string | null | undefined,
  now: Temporal.Instant,
): boolean {
  if (!date || !isCalendarDay(date)) return false;
  return isPast(rsvpDeadlineEndsAt(date, effectiveZone(timezone)), now);
}
