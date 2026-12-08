import {
  events,
  eventRsvps,
  pulseCloseFriends,
  pulseEnrollmentNotices,
  type EnrollmentState,
  type EventRsvp,
} from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { jsonEachIn } from "@shared/db-utils";
import { eq, inArray } from "drizzle-orm";
import { Data, Effect } from "effect";

/**
 * Pulse-side DSAR account export (GDPR Art. 15, the right of access).
 *
 * Endpoint hit by osn-api's export fan-out. Reads the requesting account's
 * Pulse-scoped personal data for the supplied profile IDs and returns it as
 * a list of `{ section, record }` lines. The route serialises these to
 * NDJSON; osn-api wraps them in its outer export envelope (header +
 * terminator), so this layer emits data lines only.
 *
 * Sections (per `wiki/compliance/dsar.md` §Art.15):
 *   - `pulse.rsvps`         — the account's RSVPs.
 *   - `pulse.events_hosted` — events the account created.
 *   - `pulse.close_friends` — the account's Pulse close-friends edges.
 *   - `pulse.enrolment`     — what Pulse last asked osn-api to record about
 *     the account's Pulse enrolment (`pulse_enrollment_notices`), with no id.
 *
 * The correlation cache (`pulse_profile_accounts`) and onboarding opt-ins
 * are intentionally excluded — they are not user-facing personal records.
 */

export class PulseExportDbError extends Data.TaggedError("PulseExportDbError")<{
  readonly cause: unknown;
}> {}

/** One RSVP the account made (`pulse.rsvps`). */
export interface RsvpExportRecord {
  readonly eventId: string;
  readonly status: EventRsvp["status"];
  readonly createdAt: Date;
  /** Omitted entirely when the arrival carried no share source. */
  readonly shareSourceFirst?: string;
}

/** One event the account created (`pulse.events_hosted`). */
export interface HostedEventExportRecord {
  readonly id: string;
  readonly title: string;
  readonly startTime: Date;
  readonly createdAt: Date;
}

/** One close-friends edge the account owns (`pulse.close_friends`). */
export interface CloseFriendExportRecord {
  readonly friendId: string;
  readonly createdAt: Date;
}

/**
 * What Pulse last asked osn-api to record about the account's Pulse enrolment
 * (`pulse.enrolment`). Carries no account id.
 */
export interface EnrolmentExportRecord {
  readonly state: EnrollmentState;
  /** When Pulse asked. */
  readonly requestedAt: Date;
  /**
   * When osn-api answered a call made 15 minutes or more after the ask, which
   * settles it; null until then, though an earlier call may already have
   * delivered the state.
   */
  readonly sentAt: Date | null;
}

/**
 * A single NDJSON data line. The section tag fixes the record shape, so a
 * reader that switches on `section` knows exactly which fields it has.
 */
export type ExportLine =
  | { readonly section: "pulse.rsvps"; readonly record: RsvpExportRecord }
  | { readonly section: "pulse.events_hosted"; readonly record: HostedEventExportRecord }
  | { readonly section: "pulse.close_friends"; readonly record: CloseFriendExportRecord }
  | { readonly section: "pulse.enrolment"; readonly record: EnrolmentExportRecord };

/** The account's enrolment-notice line, read by its primary key; none when it has no row. */
const enrolmentLines = (accountId: string): Effect.Effect<ExportLine[], PulseExportDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            state: pulseEnrollmentNotices.state,
            requestedAt: pulseEnrollmentNotices.requestedAt,
            sentAt: pulseEnrollmentNotices.sentAt,
          })
          .from(pulseEnrollmentNotices)
          .where(eq(pulseEnrollmentNotices.accountId, accountId))
          .limit(1),
      catch: (cause) => new PulseExportDbError({ cause }),
    });
    return rows.map((row): ExportLine => ({
      section: "pulse.enrolment",
      record: {
        state: row.state,
        requestedAt: new Date(row.requestedAt * 1_000),
        sentAt: row.sentAt === null ? null : new Date(row.sentAt * 1_000),
      },
    }));
  });

/**
 * Collect every export line for the account and its profile IDs. The
 * enrolment line is the account's; the rest are its profiles', and empty
 * `profileIds` yields none of them (osn-api still appends its terminator).
 */
export const collectExport = (
  accountId: string,
  profileIds: string[],
): Effect.Effect<ExportLine[], PulseExportDbError, Db> =>
  Effect.gen(function* () {
    const enrolment = yield* enrolmentLines(accountId);
    if (profileIds.length === 0) return enrolment;
    const { db } = yield* Db;

    // The three reads depend only on `profileIds`, so they run together: in
    // parallel on D1, one after another on bun:sqlite.
    const [rsvps, hosted, closeFriends] = yield* Effect.all(
      [
        Effect.tryPromise({
          try: () =>
            db
              .select({
                eventId: eventRsvps.eventId,
                status: eventRsvps.status,
                shareSourceFirst: eventRsvps.shareSourceFirst,
                createdAt: eventRsvps.createdAt,
              })
              .from(eventRsvps)
              .where(inArray(eventRsvps.profileId, jsonEachIn(profileIds))),
          catch: (cause) => new PulseExportDbError({ cause }),
        }),
        Effect.tryPromise({
          try: () =>
            db
              .select({
                id: events.id,
                title: events.title,
                startTime: events.startTime,
                createdAt: events.createdAt,
              })
              .from(events)
              .where(inArray(events.createdByProfileId, jsonEachIn(profileIds))),
          catch: (cause) => new PulseExportDbError({ cause }),
        }),
        Effect.tryPromise({
          try: () =>
            db
              .select({
                friendId: pulseCloseFriends.friendId,
                createdAt: pulseCloseFriends.createdAt,
              })
              .from(pulseCloseFriends)
              .where(inArray(pulseCloseFriends.profileId, jsonEachIn(profileIds))),
          catch: (cause) => new PulseExportDbError({ cause }),
        }),
      ],
      { concurrency: "unbounded" },
    );

    const lines: ExportLine[] = [];
    for (const r of rsvps) {
      const base = { eventId: r.eventId, status: r.status, createdAt: r.createdAt };
      // `share_source_first` is only present for sourced arrivals.
      const record: RsvpExportRecord =
        r.shareSourceFirst == null ? base : { ...base, shareSourceFirst: r.shareSourceFirst };
      lines.push({ section: "pulse.rsvps", record });
    }
    for (const e of hosted) {
      lines.push({
        section: "pulse.events_hosted",
        record: { id: e.id, title: e.title, startTime: e.startTime, createdAt: e.createdAt },
      });
    }
    for (const cf of closeFriends) {
      lines.push({
        section: "pulse.close_friends",
        record: { friendId: cf.friendId, createdAt: cf.createdAt },
      });
    }
    lines.push(...enrolment);
    return lines;
  });
