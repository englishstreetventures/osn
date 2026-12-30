import { events, eventRsvps, type Event, type EventRsvp } from "@pulse/db/schema";
import { Db, type DbService } from "@pulse/db/service";
import { commitBatchResults, insertManyViaJsonEach, rowsChanged } from "@shared/db-utils";
import { and, count, desc, eq, exists, getTableColumns, isNull, ne, sql } from "drizzle-orm";
import { Data, Effect, Schema } from "effect";

import { currentTime } from "../lib/clock";
import { MAX_EVENT_GUESTS } from "../lib/limits";
import { ShareSourceSchema, type ShareSource } from "../lib/shareSource";
import {
  metricRsvpAttributionFirst,
  metricRsvpAttributionLast,
  metricRsvpInviteBatch,
  metricRsvpListed,
  metricRsvpUpserted,
} from "../metrics";
import { getCloseFriendsOfBatch, DatabaseError as CloseFriendsDatabaseError } from "./closeFriends";
import { EventNotFound, DatabaseError, ValidationError } from "./events";
import {
  getConnectionIds,
  getProfileDisplays,
  GraphBridgeError,
  type ProfileDisplay,
} from "./graphBridge";
import { getAttendanceVisibilityBatch, insertPulseProfile } from "./pulseUsers";

export class RsvpNotFound extends Data.TaggedError("RsvpNotFound")<{
  readonly eventId: string;
  readonly profileId: string;
}> {}

class NotInvited extends Data.TaggedError("NotInvited")<{
  readonly eventId: string;
  readonly profileId: string;
}> {}

export class GuestListHidden extends Data.TaggedError("GuestListHidden")<{
  readonly eventId: string;
}> {}

class NotEventOwner extends Data.TaggedError("NotEventOwner")<{
  readonly eventId: string;
}> {}

const RsvpStatusSchema = Schema.Literals(["going", "maybe", "not_going"]);

const UpsertRsvpSchema = Schema.Struct({
  status: RsvpStatusSchema,
  shareSource: Schema.optional(ShareSourceSchema),
});

const InviteGuestsSchema = Schema.Struct({
  profileIds: Schema.Array(Schema.NonEmptyString).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_EVENT_GUESTS),
  ),
});

export interface RsvpWithProfile extends EventRsvp {
  profile: ProfileDisplay | null;
  /**
   * True when this attendee has marked the current viewer as a close
   * friend. Computed server-side against the OSN graph so the client
   * can't derive it by other means. Used for two things:
   *   1. Surfaces friendly attendees at the top of the returned list
   *      (see the close-friend-first sort in `listRsvps`).
   *   2. Drives the green-outline avatar affordance on the
   *      event-detail page.
   *
   * This is a display signal only — it is NEVER used as a visibility
   * gate. Attendance visibility is `"connections" | "no_one"`.
   *
   * Always false for unauthenticated viewers.
   */
  isCloseFriend: boolean;
}

interface RsvpCounts {
  going: number;
  maybe: number;
  not_going: number;
  invited: number;
}

const genRsvpId = () => "rsvp_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

const loadEvent = (eventId: string): Effect.Effect<Event, EventNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db.select().from(events).where(eq(events.id, eventId)).limit(1) as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rows.length === 0) {
      return yield* Effect.fail(new EventNotFound({ id: eventId }));
    }
    return rows[0]!;
  });

const loadEventWithRsvp = (
  eventId: string,
  profileId: string,
): Effect.Effect<{ event: Event; existing: EventRsvp | null }, EventNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ event: Event; rsvp: EventRsvp | null }[]> =>
        db
          .select({ event: events, rsvp: eventRsvps })
          .from(events)
          .leftJoin(
            eventRsvps,
            and(eq(eventRsvps.eventId, events.id), eq(eventRsvps.profileId, profileId)),
          )
          .where(eq(events.id, eventId))
          .limit(1) as Promise<{ event: Event; rsvp: EventRsvp | null }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const row = rows[0];
    if (!row) return yield* Effect.fail(new EventNotFound({ id: eventId }));
    return { event: row.event, existing: row.rsvp };
  });

const notCancelled = (eventId: string) =>
  and(eq(events.id, eventId), ne(events.status, "cancelled"));

const insertReply = (db: DbService["db"], row: EventRsvp) =>
  db
    .insert(eventRsvps)
    .select(
      sql`select ${sql.join(
        Object.entries(getTableColumns(eventRsvps)).map(
          ([key, column]) => sql`${sql.param(row[key as keyof EventRsvp], column)}`,
        ),
        sql`, `,
      )} from ${events} where ${notCancelled(row.eventId)}`,
    )
    .onConflictDoNothing({ target: [eventRsvps.eventId, eventRsvps.profileId] })
    .returning();

const refuseUnlessLive = (
  eventId: string,
): Effect.Effect<void, EventNotFound | ValidationError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const event = yield* loadEvent(eventId);
    if (event.status === "cancelled" || event.hardDeleteAt !== null) {
      return yield* Effect.fail(new ValidationError({ cause: "This event is cancelled" }));
    }
  });

const computeCanSeeAnyRsvps = (
  event: Event,
  viewerId: string | null,
): Effect.Effect<boolean, DatabaseError | GraphBridgeError, Db> =>
  Effect.gen(function* () {
    if (viewerId && viewerId === event.createdByProfileId) return true;
    switch (event.guestListVisibility) {
      case "public":
        return true;
      case "connections": {
        if (!viewerId) return false;
        const connectionSet = yield* getConnectionIds(event.createdByProfileId);
        return connectionSet.has(viewerId);
      }
      case "private":
        return false;
    }
  });

const filterByAttendeePrivacy = (
  event: Event,
  rows: RsvpWithProfile[],
  viewerId: string | null,
): Effect.Effect<
  RsvpWithProfile[],
  DatabaseError | GraphBridgeError | CloseFriendsDatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const attendeeIds = Array.from(new Set(rows.map((r) => r.profileId)));

    const needsConnections =
      viewerId !== null &&
      viewerId !== event.createdByProfileId &&
      event.guestListVisibility !== "public";

    const [closeFriendsOfViewer, viewerConnections] = yield* Effect.all(
      [
        viewerId
          ? getCloseFriendsOfBatch(viewerId, attendeeIds)
          : Effect.succeed(new Set<string>()),
        needsConnections && viewerId
          ? getConnectionIds(viewerId)
          : Effect.succeed(new Set<string>()),
      ] as const,
      { concurrency: "unbounded" },
    );

    const stampCloseFriend = (row: RsvpWithProfile): RsvpWithProfile => ({
      ...row,
      isCloseFriend: closeFriendsOfViewer.has(row.profileId),
    });

    if (viewerId && viewerId === event.createdByProfileId) {
      return rows.map(stampCloseFriend);
    }

    if (event.guestListVisibility === "public") {
      return rows.map(stampCloseFriend);
    }

    const visibilityMap = yield* getAttendanceVisibilityBatch(attendeeIds);

    return rows
      .filter((row) => {
        if (viewerId && row.profileId === viewerId) return true;

        const visibility = visibilityMap.get(row.profileId) ?? "connections";
        switch (visibility) {
          case "no_one":
            return false;
          case "connections":
            return viewerId != null && viewerConnections.has(row.profileId);
        }
      })
      .map(stampCloseFriend);
  });

/**
 * Create or update an RSVP for the caller on a given event.
 *
 * Enforces, in this order:
 *   - event must exist
 *   - "invited" status is never accepted from end users (organiser-only,
 *     via inviteGuests)
 *   - joinPolicy === "guest_list" → the caller must already have an
 *     "invited" row; otherwise NotInvited. First, so an uninvited caller is
 *     refused the same way whatever state the event is in.
 *   - event.status === "cancelled" → rejected
 *   - event.allowInterested === false → rejects status === "maybe"
 *
 * The writes carry the cancelled check too, so an event cancelled after the
 * read takes no reply and is refused as if it had been cancelled before.
 *
 * Also lazily ensures a pulse_users row exists for the caller.
 */
export const upsertRsvp = (
  eventId: string,
  profileId: string,
  data: unknown,
): Effect.Effect<EventRsvp, EventNotFound | ValidationError | NotInvited | DatabaseError, Db> =>
  Effect.gen(function* () {
    const validated = yield* Schema.decodeUnknownEffect(UpsertRsvpSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const { event, existing } = yield* loadEventWithRsvp(eventId, profileId);

    if (event.joinPolicy === "guest_list" && event.createdByProfileId !== profileId) {
      if (existing === null) {
        return yield* Effect.fail(new NotInvited({ eventId, profileId }));
      }
    }

    if (event.status === "cancelled") {
      return yield* Effect.fail(new ValidationError({ cause: "This event is cancelled" }));
    }

    if (validated.status === "maybe" && !event.allowInterested) {
      return yield* Effect.fail(
        new ValidationError({ cause: "This event does not accept 'Maybe' RSVPs" }),
      );
    }

    const { db } = yield* Db;
    const now = currentTime();

    const isOrganiser = event.createdByProfileId === profileId;
    const incomingSource: ShareSource | undefined =
      validated.shareSource && !isOrganiser ? validated.shareSource : undefined;

    if (existing === null) {
      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            insertPulseProfile(db, profileId, now),
            insertReply(db, {
              id: genRsvpId(),
              eventId,
              profileId,
              status: validated.status,
              invitedByProfileId: null,
              shareSourceFirst: incomingSource ?? null,
              shareSourceFirstSeenAt: incomingSource ? now : null,
              shareSourceLast: incomingSource ?? null,
              shareSourceLastSeenAt: incomingSource ? now : null,
              createdAt: now,
            }),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const [inserted] = results[1] as EventRsvp[];
      if (inserted) {
        metricRsvpUpserted(validated.status, true, "ok");
        if (incomingSource) {
          metricRsvpAttributionFirst(incomingSource);
          metricRsvpAttributionLast(incomingSource);
        }
        return inserted;
      }
    }

    const reply = and(
      eq(eventRsvps.eventId, eventId),
      eq(eventRsvps.profileId, profileId),
      exists(
        db
          .select({ one: sql`1` })
          .from(events)
          .where(notCancelled(eventId)),
      ),
    );
    const lastSource = incomingSource
      ? { shareSourceLast: incomingSource, shareSourceLastSeenAt: now }
      : {};
    const write = db
      .update(eventRsvps)
      .set({ status: validated.status, ...lastSource })
      .where(reply)
      .returning();
    const firstSource = incomingSource
      ? [
          db
            .update(eventRsvps)
            .set({ shareSourceFirst: incomingSource, shareSourceFirstSeenAt: now })
            .where(and(reply, isNull(eventRsvps.shareSourceFirst))),
        ]
      : [];
    const results = yield* Effect.tryPromise({
      try: () => commitBatchResults(db, [...firstSource, write]),
      catch: (cause) => new DatabaseError({ cause }),
    });
    const [row] = results.at(-1) as EventRsvp[];
    if (!row) {
      yield* refuseUnlessLive(eventId);
      return yield* Effect.fail(new EventNotFound({ id: eventId }));
    }

    metricRsvpUpserted(validated.status, false, "ok");
    if (incomingSource) {
      if (rowsChanged(results[0]) > 0) metricRsvpAttributionFirst(incomingSource);
      metricRsvpAttributionLast(incomingSource);
    }
    return row;
  }).pipe(Effect.withSpan("rsvps.upsert"));

/**
 * Organiser-only: bulk-invite users to a guest-list event. Creates rows
 * with status = "invited" for users that don't already have an RSVP.
 * Existing rows are left untouched (so accepted invites stay accepted).
 * Refused on a cancelled event, or one scheduled for deletion.
 */
export const inviteGuests = (
  eventId: string,
  organiserId: string,
  data: unknown,
): Effect.Effect<
  { invited: number },
  EventNotFound | NotEventOwner | ValidationError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const validated = yield* Schema.decodeUnknownEffect(InviteGuestsSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const event = yield* loadEvent(eventId);
    if (event.createdByProfileId !== organiserId) {
      return yield* Effect.fail(new NotEventOwner({ eventId }));
    }
    if (event.status === "cancelled" || event.hardDeleteAt !== null) {
      return yield* Effect.fail(new ValidationError({ cause: "This event is cancelled" }));
    }

    const { db } = yield* Db;

    const now = currentTime();
    const rows = validated.profileIds.map((uid) => ({
      id: genRsvpId(),
      eventId,
      profileId: uid,
      status: "invited" as const,
      invitedByProfileId: organiserId,
      createdAt: now,
    }));
    const live = db
      .select({ one: sql`1` })
      .from(events)
      .where(and(notCancelled(eventId), isNull(events.hardDeleteAt)));
    const result = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve<unknown>(
          db.run(
            insertManyViaJsonEach(eventRsvps, rows, {
              where: exists(live),
              onConflictDoNothing: [eventRsvps.eventId, eventRsvps.profileId],
            }),
          ),
        ),
      catch: (cause) => new DatabaseError({ cause }),
    });
    const invited = rowsChanged(result);
    if (invited === 0) yield* refuseUnlessLive(eventId);
    metricRsvpInviteBatch(invited, "ok");
    return { invited };
  }).pipe(Effect.withSpan("rsvps.invite_guests"));

/**
 * Returns RSVPs for an event, joined with user display metadata, after
 * applying visibility filtering. Returns an empty array when the viewer
 * has no access (not an error — the caller decides how to present it).
 *
 * **Invited-status is organiser-only.** Queries with `status: "invited"`
 * are rejected unless the viewer is the event organiser, because an
 * invite list is the organiser's address book for the event and the
 * invitees never opted to be shown (unlike attendees who chose "going").
 */
export const listRsvps = (
  eventId: string,
  viewerId: string | null,
  options: {
    status?: EventRsvp["status"];
    limit?: number;
    /**
     * Already-loaded event row. The routes gate every RSVP
     * read behind `loadVisibleEvent`, which has just fetched this exact
     * row — passing it here skips the redundant internal re-fetch.
     * When omitted the event is loaded (and 404-checked) as before.
     */
    event?: Event;
  } = {},
): Effect.Effect<
  RsvpWithProfile[],
  EventNotFound | DatabaseError | GraphBridgeError | CloseFriendsDatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const hinted = options.event && options.event.id === eventId ? options.event : undefined;
    const event = hinted ?? (yield* loadEvent(eventId));

    if (options.status === "invited" && viewerId !== event.createdByProfileId) {
      metricRsvpListed("invited", 0);
      return [];
    }

    const canSee = yield* computeCanSeeAnyRsvps(event, viewerId);
    if (!canSee) {
      metricRsvpListed(options.status ?? "all", 0);
      return [];
    }

    const { db } = yield* Db;
    const limit = Math.min(Math.max(1, options.limit ?? 50), 200);

    const fetchLimit = Math.min(limit * 4, 200);

    const filters = [eq(eventRsvps.eventId, eventId)];
    if (options.status) filters.push(eq(eventRsvps.status, options.status));

    const rsvpRows = yield* Effect.tryPromise({
      try: (): Promise<EventRsvp[]> =>
        db
          .select()
          .from(eventRsvps)
          .where(and(...filters))
          .orderBy(desc(eventRsvps.createdAt))
          .limit(fetchLimit) as Promise<EventRsvp[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });

    const profileIds = Array.from(new Set(rsvpRows.map((r) => r.profileId)));
    const profileMap = yield* getProfileDisplays(profileIds);
    const joined: RsvpWithProfile[] = rsvpRows.map((row) =>
      Object.assign({}, row, {
        profile: profileMap.get(row.profileId) ?? null,
        isCloseFriend: false,
      }),
    );

    const filtered = yield* filterByAttendeePrivacy(event, joined, viewerId);

    const sorted = filtered.toSorted((a: RsvpWithProfile, b: RsvpWithProfile) => {
      if (a.isCloseFriend === b.isCloseFriend) return 0;
      return a.isCloseFriend ? -1 : 1;
    });
    const sliced = sorted.slice(0, limit);
    metricRsvpListed(options.status ?? "all", sliced.length);
    return sliced;
  }).pipe(Effect.withSpan("rsvps.list"));

/**
 * Returns the latest N RSVPs (default 5) for the inline "who's going" strip
 * on the event detail page. Shorthand over listRsvps with status=going.
 */
export const latestRsvps = (
  eventId: string,
  viewerId: string | null,
  limit = 5,
  event?: Event,
): Effect.Effect<
  RsvpWithProfile[],
  EventNotFound | DatabaseError | GraphBridgeError | CloseFriendsDatabaseError,
  Db
> => listRsvps(eventId, viewerId, { status: "going", limit, event });

/**
 * Returns the counts per status. Counts are always visible (they don't
 * leak identity). Does not apply the attendee-privacy filter — that's for
 * detail rows, not aggregates.
 */
export const rsvpCounts = (
  eventId: string,
  event?: Event,
): Effect.Effect<RsvpCounts, EventNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    if (!event || event.id !== eventId) yield* loadEvent(eventId);
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ status: EventRsvp["status"]; total: number }[]> =>
        db
          .select({ status: eventRsvps.status, total: count() })
          .from(eventRsvps)
          .where(eq(eventRsvps.eventId, eventId))
          .groupBy(eventRsvps.status) as Promise<{ status: EventRsvp["status"]; total: number }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const counts: RsvpCounts = { going: 0, maybe: 0, not_going: 0, invited: 0 };
    for (const row of rows) counts[row.status] = Number(row.total);
    return counts;
  });
