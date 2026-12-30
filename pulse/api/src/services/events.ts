import { events, eventComms, eventLineup, eventRsvps } from "@pulse/db/schema";
import type { Event } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { commitBatchResults, jsonEachIn } from "@shared/db-utils";
import { toEpochSeconds } from "@shared/db-utils/instant";
import type { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { SQLiteUpdateSetSource } from "drizzle-orm/sqlite-core";
import { Data, Effect, Schema } from "effect";

import { MomentFromString, after, currentTime, startOfToday, wholeSecond } from "../lib/clock";
import {
  MAX_PRICE_MAJOR,
  SUPPORTED_CURRENCIES,
  toMinorUnits,
  type SupportedCurrency,
} from "../lib/currency";
import {
  AUTO_CLOSE_NO_END_TIME_HOURS,
  MAX_EVENT_DURATION_HOURS,
  MAYBE_FINISHED_AFTER_HOURS,
} from "../lib/limits";
import {
  metricCalendarListed,
  metricEventCreated,
  metricEventDeleted,
  metricEventStatusTransition,
  metricEventStatusTransitionBatch,
  metricEventUpdated,
  metricEventValidationFailure,
  metricEventsListed,
  withEventCreateDuration,
} from "../metrics";
import {
  getCloseFriendIdsForViewer,
  DatabaseError as CloseFriendsDatabaseError,
} from "./closeFriends";
import { buildVisibilityFilter } from "./eventVisibility";

const MAX_EVENT_DURATION_MS = MAX_EVENT_DURATION_HOURS * 60 * 60 * 1000;
const MAYBE_FINISHED_AFTER_MS = MAYBE_FINISHED_AFTER_HOURS * 60 * 60 * 1000;
const AUTO_CLOSE_NO_END_TIME_MS = AUTO_CLOSE_NO_END_TIME_HOURS * 60 * 60 * 1000;

export class EventNotFound extends Data.TaggedError("EventNotFound")<{
  readonly id: string;
}> {}

export class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

export class ValidationError extends Data.TaggedError("ValidationError")<{
  readonly cause: unknown;
}> {}

export class NotEventOwner extends Data.TaggedError("NotEventOwner")<{
  readonly id: string;
}> {}

const StatusEnum = Schema.Literals([
  "upcoming",
  "ongoing",
  "maybe_finished",
  "finished",
  "cancelled",
]);
const VisibilityEnum = Schema.Literals(["public", "private"]);
const GuestListVisibilityEnum = Schema.Literals(["public", "connections", "private"]);
const JoinPolicyEnum = Schema.Literals(["open", "guest_list"]);
const CommsChannelSchema = Schema.Literals(["sms", "email"]);
const CommsChannelsSchema = Schema.Array(CommsChannelSchema).check(
  Schema.isMinLength(1),
  Schema.makeFilter((channels) =>
    new Set(channels).size === channels.length
      ? undefined
      : "commsChannels must not contain duplicates",
  ),
);

const ValidUrl = Schema.String.check(Schema.makeFilter((s) => URL.parse(s) !== null));

const LatitudeSchema = Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 }));
const LongitudeSchema = Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 }));

const TitleString = Schema.NonEmptyString.check(Schema.isMaxLength(200));
const DescriptionString = Schema.String.check(Schema.isMaxLength(5000));
const LocationString = Schema.String.check(Schema.isMaxLength(500));
const VenueString = Schema.String.check(Schema.isMaxLength(500));
const CategoryString = Schema.String.check(Schema.isMaxLength(100));

const PriceAmountMajor = Schema.Number.check(
  Schema.isBetween(
    { minimum: 0, maximum: MAX_PRICE_MAJOR },
    { message: `price must be between 0 and ${MAX_PRICE_MAJOR}` },
  ),
);
const CurrencySchema = Schema.Literals(SUPPORTED_CURRENCIES);

const priceInvariant = <
  T extends { priceAmount?: number | null; priceCurrency?: SupportedCurrency | null },
>(
  s: T,
): boolean => {
  const amountProvided = "priceAmount" in s && s.priceAmount !== undefined;
  const currencyProvided = "priceCurrency" in s && s.priceCurrency !== undefined;
  if (amountProvided !== currencyProvided) return false;
  if (!amountProvided) return true;
  return (s.priceAmount === null) === (s.priceCurrency === null);
};

const InsertEventSchema = Schema.Struct({
  title: TitleString,
  description: Schema.optional(DescriptionString),
  location: Schema.optional(LocationString),
  venue: Schema.optional(VenueString),
  latitude: Schema.optional(LatitudeSchema),
  longitude: Schema.optional(LongitudeSchema),
  category: Schema.optional(CategoryString),
  startTime: MomentFromString,
  endTime: Schema.optional(MomentFromString),
  status: Schema.optional(StatusEnum),
  imageUrl: Schema.optional(ValidUrl),
  visibility: Schema.optional(VisibilityEnum),
  guestListVisibility: Schema.optional(GuestListVisibilityEnum),
  joinPolicy: Schema.optional(JoinPolicyEnum),
  allowInterested: Schema.optional(Schema.Boolean),
  commsChannels: Schema.optional(CommsChannelsSchema),
  priceAmount: Schema.optional(Schema.NullOr(PriceAmountMajor)),
  priceCurrency: Schema.optional(Schema.NullOr(CurrencySchema)),
}).check(
  Schema.makeFilter((v) =>
    priceInvariant(v)
      ? undefined
      : "priceAmount and priceCurrency must both be set or both be null",
  ),
);

const UpdateEventSchema = Schema.Struct({
  title: Schema.optional(TitleString),
  description: Schema.optional(DescriptionString),
  location: Schema.optional(LocationString),
  venue: Schema.optional(VenueString),
  latitude: Schema.optional(LatitudeSchema),
  longitude: Schema.optional(LongitudeSchema),
  category: Schema.optional(CategoryString),
  startTime: Schema.optional(MomentFromString),
  endTime: Schema.optional(MomentFromString),
  status: Schema.optional(StatusEnum),
  imageUrl: Schema.optional(ValidUrl),
  visibility: Schema.optional(VisibilityEnum),
  guestListVisibility: Schema.optional(GuestListVisibilityEnum),
  joinPolicy: Schema.optional(JoinPolicyEnum),
  allowInterested: Schema.optional(Schema.Boolean),
  commsChannels: Schema.optional(CommsChannelsSchema),
  priceAmount: Schema.optional(Schema.NullOr(PriceAmountMajor)),
  priceCurrency: Schema.optional(Schema.NullOr(CurrencySchema)),
}).check(
  Schema.makeFilter((v) =>
    priceInvariant(v)
      ? undefined
      : "priceAmount and priceCurrency must both be set or both be null",
  ),
);

interface ListEventsParams {
  status?: "upcoming" | "ongoing" | "maybe_finished" | "finished" | "cancelled";
  category?: string;
  limit?: string;
  /**
   * If provided, the viewer's own private events stay visible while other
   * users' private events are filtered out. When omitted, ALL private
   * events are filtered out (discovery behaviour).
   */
  viewerId?: string | null;
  /**
   * Optional map viewport — all four present or none. When present, rows
   * are filtered to the box; NULL-lat/lng events are dropped (`gte`/`lte`
   * never match NULL), matching the venues bbox behaviour.
   */
  minLat?: number;
  maxLat?: number;
  minLng?: number;
  maxLng?: number;
}

const deriveStatus = (event: Event, now: Temporal.Instant): Event["status"] => {
  if (event.status === "cancelled" || event.status === "finished") return event.status;
  const started = event.startTime.epochMilliseconds <= now.epochMilliseconds;
  if (!started) return "upcoming";

  if (event.endTime !== null) {
    return event.endTime.epochMilliseconds <= now.epochMilliseconds ? "finished" : "ongoing";
  }

  const elapsedMs = now.epochMilliseconds - event.startTime.epochMilliseconds;
  if (elapsedMs >= AUTO_CLOSE_NO_END_TIME_MS) return "finished";
  if (elapsedMs >= MAYBE_FINISHED_AFTER_MS) return "maybe_finished";
  return "ongoing";
};

type WrittenStatus = "upcoming" | "ongoing" | "finished";

const statusHolds = (to: WrittenStatus, now: Temporal.Instant): SQL | undefined => {
  if (to === "upcoming") return gt(events.startTime, now);
  const started = lte(events.startTime, now);
  if (to === "ongoing") return and(started, or(isNull(events.endTime), gt(events.endTime, now)));
  return and(
    started,
    or(
      lte(events.endTime, now),
      and(isNull(events.endTime), lte(events.startTime, after(now, -AUTO_CLOSE_NO_END_TIME_MS))),
    ),
  );
};

const storedEvents = (
  copies: readonly Event[],
  now: Temporal.Instant,
): Effect.Effect<Map<string, Event>, DatabaseError, Db> =>
  Effect.gen(function* () {
    if (copies.length === 0) return new Map();
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db
          .select()
          .from(events)
          .where(inArray(events.id, jsonEachIn(copies.map((copy) => copy.id)))) as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const readPublic = new Set(
      copies.flatMap((copy) => (copy.visibility === "public" ? copy.id : [])),
    );
    const shown = rows.filter((row) => row.visibility === "public" || !readPublic.has(row.id));
    return new Map(
      shown.map((row) => [
        row.id,
        deriveStatus(row, now) === "maybe_finished"
          ? { ...row, status: "maybe_finished" as const }
          : row,
      ]),
    );
  });

/**
 * Derives the event's status from its times and stores it when it moved.
 *
 * The write matches only a row that still has the status the copy was read with
 * and times that still put it in the new one. When it matches nothing, another
 * request changed the event since the read: the answer is the row as stored,
 * or the copy itself when the event has turned private since it was read, since
 * the caller's visibility check passed the copy and not the row.
 */
export const applyTransition = (event: Event): Effect.Effect<Event, DatabaseError, Db> => {
  const now = currentTime();
  const derived = deriveStatus(event, now);
  if (derived === event.status) return Effect.succeed(event);

  if (derived === "maybe_finished" || derived === "cancelled") {
    return Effect.succeed({ ...event, status: derived });
  }

  const previous = event.status;
  return Effect.gen(function* () {
    const { db } = yield* Db;
    const written = yield* Effect.tryPromise({
      try: () =>
        db
          .update(events)
          .set({ status: derived, updatedAt: now })
          .where(
            and(eq(events.id, event.id), eq(events.status, previous), statusHolds(derived, now)),
          )
          .returning({ id: events.id }),
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (written.length === 0) return (yield* storedEvents([event], now)).get(event.id) ?? event;
    metricEventStatusTransition(previous, derived);
    return { ...event, status: derived, updatedAt: now };
  }).pipe(
    Effect.withSpan("events.apply_transition", {
      attributes: { "event.from": previous, "event.to": derived },
    }),
  );
};

/**
 * Batch variant of {@link applyTransition} for the list read paths.
 * The per-row version issues one `UPDATE` per
 * transitioning event, so a page of N stale rows costs N writes.
 * This helper derives every row's status with a single `now`, groups
 * the rows that need persisting by their (fromStatus → toStatus) pair,
 * and issues ONE `UPDATE events SET status = ? WHERE id IN (…)` per group,
 * under the same conditions on the stored status and times — at most a
 * handful of writes per page regardless of N, and one read for every row that
 * no write matched, answered by the same rule.
 *
 * Semantics are identical to mapping `applyTransition` over the rows:
 *   - terminal / unchanged rows are returned as-is,
 *   - "maybe_finished" stays a display-only projection (never persisted),
 *   - persisted transitions stamp `updatedAt` and fire the
 *     `status_transitions` counter once per event (batched `add(count)`),
 *   - each group carries the same "events.apply_transition" span with
 *     the same from/to attributes.
 *
 * Row order is preserved in the returned array.
 */
export const applyTransitions = (
  rows: readonly Event[],
): Effect.Effect<Event[], DatabaseError, Db> => {
  const now = currentTime();
  const derivedRows = rows.map((event) => ({ event, derived: deriveStatus(event, now) }));

  const groups = new Map<string, { from: Event["status"]; to: WrittenStatus; ids: string[] }>();
  for (const { event, derived } of derivedRows) {
    if (derived === event.status || derived === "maybe_finished" || derived === "cancelled") {
      continue;
    }
    const key = `${event.status}→${derived}`;
    const group = groups.get(key) ?? { from: event.status, to: derived, ids: [] };
    group.ids.push(event.id);
    groups.set(key, group);
  }

  const project = (written: ReadonlySet<string>, stored: ReadonlyMap<string, Event>): Event[] =>
    // oxlint-disable-next-line no-map-spread
    derivedRows.map(({ event, derived }) => {
      if (derived === event.status) return event;
      if (derived === "maybe_finished") return { ...event, status: derived };
      if (!written.has(event.id)) return stored.get(event.id) ?? event;
      return { ...event, status: derived, updatedAt: now };
    });

  if (groups.size === 0) return Effect.sync(() => project(new Set(), new Map()));

  return Effect.gen(function* () {
    const { db } = yield* Db;
    const written = new Set<string>();
    yield* Effect.forEach(
      [...groups.values()],
      ({ from, to, ids }) =>
        Effect.tryPromise({
          try: () =>
            db
              .update(events)
              .set({ status: to, updatedAt: now })
              .where(
                and(
                  inArray(events.id, jsonEachIn(ids)),
                  eq(events.status, from),
                  statusHolds(to, now),
                ),
              )
              .returning({ id: events.id }),
          catch: (cause) => new DatabaseError({ cause }),
        }).pipe(
          Effect.tap((hits) =>
            Effect.sync(() => {
              for (const r of hits) written.add(r.id);
              if (hits.length > 0) metricEventStatusTransitionBatch(from, to, hits.length);
            }),
          ),
          Effect.withSpan("events.apply_transition", {
            attributes: { "event.from": from, "event.to": to },
          }),
        ),
      { concurrency: "unbounded" },
    );
    const sent = new Set([...groups.values()].flatMap((g) => g.ids));
    const missed = rows.filter((row) => sent.has(row.id) && !written.has(row.id));
    return project(written, yield* storedEvents(missed, now));
  });
};

export const listEvents = (
  params: ListEventsParams,
): Effect.Effect<Event[], DatabaseError | CloseFriendsDatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const filters: SQL[] = [];

    if (params.status) {
      filters.push(eq(events.status, params.status));
    }

    if (params.category) {
      filters.push(eq(events.category, params.category));
    }

    if (
      params.minLat !== undefined &&
      params.maxLat !== undefined &&
      params.minLng !== undefined &&
      params.maxLng !== undefined
    ) {
      filters.push(gte(events.latitude, params.minLat));
      filters.push(lte(events.latitude, params.maxLat));
      filters.push(gte(events.longitude, params.minLng));
      filters.push(lte(events.longitude, params.maxLng));
    }

    filters.push(buildVisibilityFilter(params.viewerId ?? null));

    const page = Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db
          .select()
          .from(events)
          .where(filters.length > 0 ? and(...filters) : undefined)
          .orderBy(events.startTime)
          .limit(params.limit ? Math.min(Math.max(1, Number(params.limit)), 100) : 20) as Promise<
          Event[]
        >,
      catch: (cause) => new DatabaseError({ cause }),
    });

    const [transitioned, closeFriendIds] = yield* Effect.all(
      [
        Effect.flatMap(page, applyTransitions),
        params.viewerId
          ? getCloseFriendIdsForViewer(params.viewerId)
          : Effect.succeed(new Set<string>()),
      ] as const,
      { concurrency: "unbounded" },
    );

    let ranked: Event[];
    if (closeFriendIds.size === 0) {
      ranked = transitioned;
    } else {
      const friends: Event[] = [];
      const others: Event[] = [];
      for (const event of transitioned) {
        if (closeFriendIds.has(event.createdByProfileId)) friends.push(event);
        else others.push(event);
      }
      ranked = [...friends, ...others];
    }

    metricEventsListed("all", ranked.length);
    return ranked;
  }).pipe(Effect.withSpan("events.list"));

const TODAY_EVENTS_LIMIT = 200;

/**
 * Today's events, filtered to what the viewer is allowed to see.
 *
 * `viewerId` is not optional with a default: this list shipped without any
 * visibility predicate at all, so every private event starting today was
 * readable by an unauthenticated caller (the leak the
 * `buildVisibilityFilter` header warns about). Requiring the argument means
 * a new caller has to say who is asking rather than inherit a leak.
 */
export const listTodayEvents = (
  viewerId: string | null,
): Effect.Effect<Event[], DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const startOfDay = startOfToday();
    const endOfDay = after(startOfDay, 24 * 60 * 60 * 1000);

    const results = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db
          .select()
          .from(events)
          .where(
            and(
              gte(events.startTime, startOfDay),
              lt(events.startTime, endOfDay),
              buildVisibilityFilter(viewerId),
            ),
          )
          .orderBy(events.startTime)
          .limit(TODAY_EVENTS_LIMIT) as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });

    const transitioned = yield* applyTransitions(results);
    metricEventsListed("today", transitioned.length);
    return transitioned;
  }).pipe(Effect.withSpan("events.list_today"));

/**
 * One row of the personal calendar: an event the viewer is going to /
 * marked maybe / is hosting, plus the viewer's own RSVP status so the UI
 * can prompt "maybe" replies to confirm.
 */
interface CalendarEntry {
  event: Event;
  /** Viewer's own RSVP status, narrowed to the two attending states. */
  myStatus: "going" | "maybe" | null;
  isHost: boolean;
}

/**
 * The viewer's forward-looking agenda: every non-cancelled event starting
 * today or later that they are hosting OR have RSVP'd going / maybe to,
 * ordered chronologically. No visibility filter is needed — a host or an
 * RSVP'd attendee can always see the event by definition (see
 * `canViewEvent`). Today's already-finished events still belong on the
 * day's agenda, so we bound only on `startTime`, not the derived status.
 *
 * Split into two index-friendly arms instead of one OR query
 * spanning both tables. The original `events.createdBy = viewer OR
 * rsvp.status IN (…)` shape couldn't be satisfied by any single index,
 * so SQLite range-scanned every upcoming event globally before
 * filtering — cost scaled with total event volume, not per-user data.
 * Each arm here seeks on the viewer as a high-selectivity constant:
 *   • Hosted    → `events_created_by_profile_id_idx`
 *   • Attending → `event_rsvps_profile_event_idx` (profileId leading)
 * Each fetches up to `limit` rows in start-time order, the two results
 * are merged + deduped (attending wins so `myStatus` is preserved) +
 * sliced. The merged prefix of `limit` is provably the correct top-N
 * because each arm returned its earliest-startTime rows.
 */
export const listMyCalendarEvents = (
  viewerId: string,
  options: { limit?: number } = {},
): Effect.Effect<CalendarEntry[], DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const limit =
      options.limit != null && Number.isFinite(options.limit)
        ? Math.min(Math.max(1, options.limit), 100)
        : 50;
    const startOfDay = startOfToday();

    const [hostedRows, attendingRows] = yield* Effect.all(
      [
        Effect.tryPromise({
          try: (): Promise<Event[]> =>
            db
              .select()
              .from(events)
              .where(
                and(
                  eq(events.createdByProfileId, viewerId),
                  gte(events.startTime, startOfDay),
                  ne(events.status, "cancelled"),
                ),
              )
              .orderBy(asc(events.startTime), asc(events.id))
              .limit(limit) as Promise<Event[]>,
          catch: (cause) => new DatabaseError({ cause }),
        }),
        Effect.tryPromise({
          try: (): Promise<{ event: Event; rsvpStatus: "going" | "maybe" }[]> =>
            db
              .select({ event: events, rsvpStatus: eventRsvps.status })
              .from(eventRsvps)
              .innerJoin(events, eq(events.id, eventRsvps.eventId))
              .where(
                and(
                  eq(eventRsvps.profileId, viewerId),
                  inArray(eventRsvps.status, ["going", "maybe"]),
                  gte(events.startTime, startOfDay),
                  ne(events.status, "cancelled"),
                ),
              )
              .orderBy(asc(events.startTime), asc(events.id))
              .limit(limit) as Promise<{ event: Event; rsvpStatus: "going" | "maybe" }[]>,
          catch: (cause) => new DatabaseError({ cause }),
        }),
      ] as const,
      { concurrency: "unbounded" },
    );

    const byId = new Map<string, { event: Event; myStatus: "going" | "maybe" | null }>();
    for (const event of hostedRows) byId.set(event.id, { event, myStatus: null });
    for (const row of attendingRows) {
      byId.set(row.event.id, { event: row.event, myStatus: row.rsvpStatus });
    }

    const merged = [...byId.values()]
      .toSorted((a, b) => {
        const ta = a.event.startTime.epochMilliseconds;
        const tb = b.event.startTime.epochMilliseconds;
        if (ta !== tb) return ta - tb;
        return a.event.id < b.event.id ? -1 : 1;
      })
      .slice(0, limit);

    const transitionedEvents = yield* applyTransitions(merged.map((m) => m.event));
    const entries = transitionedEvents.map((e, i): CalendarEntry => ({
      event: e,
      myStatus: merged[i]!.myStatus,
      isHost: e.createdByProfileId === viewerId,
    }));

    metricCalendarListed(entries.length);
    return entries;
  }).pipe(Effect.withSpan("pulse.calendar.list_mine"));

export const getEvent = (id: string): Effect.Effect<Event, EventNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const result = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db.select().from(events).where(eq(events.id, id)).limit(1) as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });

    if (result.length === 0) {
      return yield* Effect.fail(new EventNotFound({ id }));
    }

    return yield* applyTransition(result[0]!);
  }).pipe(Effect.withSpan("events.get"));

interface CreatorInfo {
  createdByProfileId: string;
  createdByName: string | null;
  createdByAvatar: string | null;
}

export const createEvent = (
  data: unknown,
  creator: CreatorInfo,
): Effect.Effect<Event, ValidationError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const validated = yield* Schema.decodeUnknownEffect(InsertEventSchema)(data).pipe(
      Effect.tapError(() => Effect.sync(() => metricEventValidationFailure("create", "schema"))),
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const id = "evt_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const now = currentTime();

    if (validated.status === "maybe_finished") {
      metricEventValidationFailure("create", "status_not_settable");
      return yield* Effect.fail(
        new ValidationError({ cause: "status maybe_finished cannot be set" }),
      );
    }

    if (validated.startTime.epochMilliseconds <= now.epochMilliseconds) {
      metricEventValidationFailure("create", "past_start_time");
      return yield* Effect.fail(new ValidationError({ cause: "startTime must be in the future" }));
    }

    const start = wholeSecond(validated.startTime);
    const end = validated.endTime ? wholeSecond(validated.endTime) : null;
    if (end && end.epochMilliseconds <= start.epochMilliseconds) {
      metricEventValidationFailure("create", "end_not_after_start");
      return yield* Effect.fail(new ValidationError({ cause: "endTime must be after startTime" }));
    }

    if (end && end.epochMilliseconds - start.epochMilliseconds > MAX_EVENT_DURATION_MS) {
      metricEventValidationFailure("create", "duration_exceeds_max");
      return yield* Effect.fail(
        new ValidationError({
          cause: `event duration must not exceed ${MAX_EVENT_DURATION_HOURS} hours`,
        }),
      );
    }

    const { commsChannels, priceAmount, priceCurrency, ...rest } = validated;
    const priceFields =
      priceAmount != null && priceCurrency != null
        ? { priceAmount: toMinorUnits(priceAmount, priceCurrency), priceCurrency }
        : priceAmount === null && priceCurrency === null
          ? { priceAmount: null, priceCurrency: null }
          : {};
    const row: typeof events.$inferInsert = {
      ...rest,
      ...creator,
      id,
      createdAt: now,
      updatedAt: now,
      ...priceFields,
    };
    if (rest.status === "cancelled") {
      row.cancelledAt = toEpochSeconds(now);
      row.cancellationReason = "organiser";
    }
    if (commsChannels) row.commsChannels = JSON.stringify(commsChannels);

    const inserted = yield* Effect.tryPromise({
      try: (): Promise<Event[]> => db.insert(events).values(row).returning() as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (inserted.length === 0) {
      return yield* Effect.fail(new DatabaseError({ cause: "insert returned no row" }));
    }

    const result = yield* applyTransition(inserted[0]!);
    metricEventCreated(result.category, result.endTime !== null);
    return result;
  }).pipe(withEventCreateDuration, Effect.withSpan("events.create"));

const refuseSystemCancelled = (operation: "update" | "delete") =>
  Effect.suspend(() => {
    metricEventValidationFailure(operation, "system_cancelled");
    return Effect.fail(
      new ValidationError({ cause: "event was cancelled by the system and cannot be changed" }),
    );
  });

const isLeaveOwned = (event: Event): boolean =>
  event.hardDeleteAt !== null ||
  (event.cancellationReason !== null && event.cancellationReason !== "organiser");

const notLeaveOwned = and(
  isNull(events.hardDeleteAt),
  or(isNull(events.cancellationReason), eq(events.cancellationReason, "organiser")),
);

const refuseUnmatchedWrite = (
  id: string,
  operation: "update" | "delete",
): Effect.Effect<never, EventNotFound | ValidationError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const still = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db.select().from(events).where(eq(events.id, id)).limit(1) as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (still.length === 0) return yield* Effect.fail(new EventNotFound({ id }));
    if (isLeaveOwned(still[0]!)) return yield* refuseSystemCancelled(operation);
    metricEventValidationFailure(operation, "changed_meanwhile");
    return yield* Effect.fail(
      new ValidationError({ cause: "the event changed while this was being saved; try again" }),
    );
  });

export const updateEvent = (
  id: string,
  data: unknown,
  requestingProfileId: string | null = null,
): Effect.Effect<Event, EventNotFound | NotEventOwner | ValidationError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const existing = yield* getEvent(id);
    if (existing.createdByProfileId !== requestingProfileId) {
      metricEventUpdated("forbidden");
      return yield* Effect.fail(new NotEventOwner({ id }));
    }
    if (isLeaveOwned(existing)) return yield* refuseSystemCancelled("update");

    const validated = yield* Schema.decodeUnknownEffect(UpdateEventSchema)(data).pipe(
      Effect.tapError(() => Effect.sync(() => metricEventValidationFailure("update", "schema"))),
      Effect.mapError((cause) => new ValidationError({ cause })),
    );
    if (validated.status === "maybe_finished") {
      metricEventValidationFailure("update", "status_not_settable");
      return yield* Effect.fail(
        new ValidationError({ cause: "status maybe_finished cannot be set" }),
      );
    }

    const effectiveStart = wholeSecond(validated.startTime ?? existing.startTime);
    const givenEnd = validated.endTime ?? existing.endTime;
    const effectiveEnd = givenEnd ? wholeSecond(givenEnd) : null;
    const timesChange = validated.startTime !== undefined || validated.endTime !== undefined;
    if (
      timesChange &&
      effectiveEnd &&
      effectiveEnd.epochMilliseconds <= effectiveStart.epochMilliseconds
    ) {
      metricEventValidationFailure("update", "end_not_after_start");
      return yield* Effect.fail(new ValidationError({ cause: "endTime must be after startTime" }));
    }
    if (
      effectiveEnd &&
      effectiveEnd.epochMilliseconds - effectiveStart.epochMilliseconds > MAX_EVENT_DURATION_MS
    ) {
      metricEventValidationFailure("update", "duration_exceeds_max");
      return yield* Effect.fail(
        new ValidationError({
          cause: `event duration must not exceed ${MAX_EVENT_DURATION_HOURS} hours`,
        }),
      );
    }

    const now = currentTime();
    const { commsChannels, priceAmount, priceCurrency, ...rest } = validated;
    const priceFields =
      priceAmount != null && priceCurrency != null
        ? { priceAmount: toMinorUnits(priceAmount, priceCurrency), priceCurrency }
        : priceAmount === null && priceCurrency === null
          ? { priceAmount: null, priceCurrency: null }
          : {};
    const overrideFlag = existing.seriesId ? { instanceOverride: true as const } : {};
    const update: SQLiteUpdateSetSource<typeof events> = {
      ...rest,
      ...overrideFlag,
      updatedAt: now,
      ...priceFields,
    };
    if (commsChannels) update.commsChannels = JSON.stringify(commsChannels);
    if (validated.status === "cancelled") {
      update.cancelledAt = sql`COALESCE(${events.cancelledAt}, ${toEpochSeconds(now)})`;
      update.cancellationReason = "organiser";
    } else if (validated.status !== undefined) {
      update.cancelledAt = null;
      update.cancellationReason = null;
    }
    const otherTimeUnchanged =
      validated.startTime && !validated.endTime
        ? existing.endTime
          ? eq(events.endTime, existing.endTime)
          : isNull(events.endTime)
        : validated.endTime && !validated.startTime
          ? eq(events.startTime, existing.startTime)
          : undefined;
    const written = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db
          .update(events)
          .set(update)
          .where(and(eq(events.id, id), notLeaveOwned, otherTimeUnchanged))
          .returning() as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (written.length === 0) return yield* refuseUnmatchedWrite(id, "update");

    const result = yield* applyTransition(written[0]!);
    metricEventUpdated("ok");
    return result;
  }).pipe(Effect.withSpan("events.update"));

/**
 * Deletes an event its organiser owns, with its replies, messages and lineup.
 *
 * An event the leave flow cancelled or scheduled for hard delete is refused:
 * it stays for its guests until that flow takes it.
 */
export const deleteEvent = (
  id: string,
  requestingProfileId: string | null = null,
): Effect.Effect<void, EventNotFound | NotEventOwner | ValidationError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const existing = yield* getEvent(id);
    if (existing.createdByProfileId !== requestingProfileId) {
      metricEventDeleted("forbidden");
      return yield* Effect.fail(new NotEventOwner({ id }));
    }
    if (isLeaveOwned(existing)) return yield* refuseSystemCancelled("delete");

    const deletable = and(eq(events.id, id), notLeaveOwned);
    const deletableIds = db.select({ id: events.id }).from(events).where(deletable);
    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          db.delete(eventRsvps).where(inArray(eventRsvps.eventId, deletableIds)),
          db.delete(eventComms).where(inArray(eventComms.eventId, deletableIds)),
          db.delete(eventLineup).where(inArray(eventLineup.eventId, deletableIds)),
          db.delete(events).where(deletable).returning({ id: events.id }),
        ]),
      catch: (cause) => new DatabaseError({ cause }),
    });
    if ((results.at(-1) as { id: string }[]).length === 0) {
      return yield* refuseUnmatchedWrite(id, "delete");
    }
    metricEventDeleted("ok");
  }).pipe(Effect.withSpan("events.delete"));
