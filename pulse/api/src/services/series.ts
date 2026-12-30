import { events, eventSeries } from "@pulse/db/schema";
import type { Event, EventSeries, NewEventSeries } from "@pulse/db/schema";
import { Db, type DbService } from "@pulse/db/service";
import { insertManyViaJsonEach } from "@shared/db-utils";
import { toEpochSeconds } from "@shared/db-utils/instant";
import type { Temporal } from "@shared/temporal";
import {
  and,
  eq,
  exists,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect, Schema } from "effect";

import { canBatch } from "../lib/batch";
import {
  LAST_MOMENT,
  MomentFromString,
  after,
  currentTime,
  parseMoment,
  wholeSecond,
} from "../lib/clock";
import {
  metricSeriesCancelled,
  metricSeriesCreated,
  metricSeriesInstancesMaterialized,
  metricSeriesRruleRejected,
  metricSeriesUpdated,
} from "../metrics";
import { applyTransitions, DatabaseError, NotEventOwner, ValidationError } from "./events";

/** Hard cap on how many instance rows a single series can materialize. */
export const MAX_SERIES_INSTANCES = 260;

const MAX_EXPANSION_STEPS = MAX_SERIES_INSTANCES;

const CREATE_HORIZON_MS = 365 * 24 * 3_600_000 * 5;
const MAX_DURATION_MINUTES = 60 * 24 * 14;

class SeriesNotFound extends Data.TaggedError("SeriesNotFound")<{
  readonly id: string;
}> {}

class SeriesRRuleInvalid extends Data.TaggedError("SeriesRRuleInvalid")<{
  readonly reason:
    | "unsupported_freq"
    | "too_many_instances"
    | "missing_termination"
    | "parse_error";
  readonly message: string;
}> {}

interface WeekdayIndex {
  readonly [code: string]: number;
}

const WEEKDAY_INDEX: WeekdayIndex = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

interface ParsedRRule {
  freq: "WEEKLY" | "MONTHLY";
  interval: number;
  byDay: number[] | null;
  count: number | null;
  until: Temporal.Instant | null;
}

/**
 * Parses a reduced-grammar RRULE string.
 *
 * Supported: `FREQ=WEEKLY|MONTHLY`, `INTERVAL`, `BYDAY` (WEEKLY only),
 * `COUNT`, `UNTIL` (ISO-8601). Anything else is rejected.
 *
 * `dtstart` is optional because the grammar itself doesn't need it — pass it
 * when the caller knows the series start, and `UNTIL` is checked against it.
 * Without that check an `UNTIL` before `dtstart` parses cleanly and silently
 * produces a series with zero instances, which the organiser only discovers by
 * finding an empty calendar.
 */
export const parseRRule = (
  input: string,
  dtstart?: Temporal.Instant,
): Effect.Effect<ParsedRRule, SeriesRRuleInvalid> =>
  Effect.gen(function* () {
    const parts = input
      .trim()
      .split(";")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      metricSeriesRruleRejected("parse_error");
      return yield* Effect.fail(
        new SeriesRRuleInvalid({ reason: "parse_error", message: "RRULE is empty" }),
      );
    }
    const kv: Record<string, string> = {};
    for (const part of parts) {
      const [k, v] = part.split("=");
      if (!k || v == null) {
        metricSeriesRruleRejected("parse_error");
        return yield* Effect.fail(
          new SeriesRRuleInvalid({
            reason: "parse_error",
            message: `Malformed RRULE segment: ${part}`,
          }),
        );
      }
      kv[k.toUpperCase()] = v;
    }

    const freqRaw = kv.FREQ;
    if (freqRaw !== "WEEKLY" && freqRaw !== "MONTHLY") {
      metricSeriesRruleRejected("unsupported_freq");
      return yield* Effect.fail(
        new SeriesRRuleInvalid({
          reason: "unsupported_freq",
          message: `FREQ must be WEEKLY or MONTHLY, got "${freqRaw ?? "missing"}"`,
        }),
      );
    }

    const interval = kv.INTERVAL ? Number(kv.INTERVAL) : 1;
    if (!Number.isInteger(interval) || interval < 1 || interval > 52) {
      metricSeriesRruleRejected("parse_error");
      return yield* Effect.fail(
        new SeriesRRuleInvalid({
          reason: "parse_error",
          message: "INTERVAL must be an integer in [1, 52]",
        }),
      );
    }

    let byDay: number[] | null = null;
    if (kv.BYDAY != null) {
      if (freqRaw !== "WEEKLY") {
        metricSeriesRruleRejected("parse_error");
        return yield* Effect.fail(
          new SeriesRRuleInvalid({
            reason: "parse_error",
            message: "BYDAY is only supported with FREQ=WEEKLY",
          }),
        );
      }
      const days: number[] = [];
      for (const tok of kv.BYDAY.split(",")) {
        const idx = WEEKDAY_INDEX[tok.trim().toUpperCase()];
        if (idx == null) {
          metricSeriesRruleRejected("parse_error");
          return yield* Effect.fail(
            new SeriesRRuleInvalid({
              reason: "parse_error",
              message: `Invalid BYDAY token: ${tok}`,
            }),
          );
        }
        days.push(idx);
      }
      byDay = [...new Set(days)].toSorted((a, b) => a - b);
    }

    const count = kv.COUNT != null ? Number(kv.COUNT) : null;
    if (count != null && (!Number.isInteger(count) || count < 1)) {
      metricSeriesRruleRejected("parse_error");
      return yield* Effect.fail(
        new SeriesRRuleInvalid({
          reason: "parse_error",
          message: "COUNT must be a positive integer",
        }),
      );
    }
    if (count != null && count > MAX_SERIES_INSTANCES) {
      metricSeriesRruleRejected("too_many_instances");
      return yield* Effect.fail(
        new SeriesRRuleInvalid({
          reason: "too_many_instances",
          message: `COUNT exceeds MAX_SERIES_INSTANCES (${MAX_SERIES_INSTANCES})`,
        }),
      );
    }

    let until: Temporal.Instant | null = null;
    if (kv.UNTIL != null) {
      const parsed = parseMoment(kv.UNTIL);
      if (parsed === null) {
        metricSeriesRruleRejected("parse_error");
        return yield* Effect.fail(
          new SeriesRRuleInvalid({
            reason: "parse_error",
            message: "UNTIL must be an ISO-8601 timestamp",
          }),
        );
      }
      if (dtstart != null && parsed.epochMilliseconds < dtstart.epochMilliseconds) {
        metricSeriesRruleRejected("parse_error");
        return yield* Effect.fail(
          new SeriesRRuleInvalid({
            reason: "parse_error",
            message: "UNTIL must not be before the series start",
          }),
        );
      }
      until = parsed;
    }

    if (count == null && until == null) {
      metricSeriesRruleRejected("missing_termination");
      return yield* Effect.fail(
        new SeriesRRuleInvalid({
          reason: "missing_termination",
          message: "RRULE must include COUNT or UNTIL",
        }),
      );
    }

    return { freq: freqRaw, interval, byDay, count, until };
  });

/**
 * Expands an RRULE into concrete start times, walking forward from `dtstart`
 * until `count` is hit or the time passes `until`/`maxThrough`.
 *
 * A MONTHLY rule keeps the day of `dtstart`: a month that lacks that day has no
 * instance and uses up none of `count`, as RFC 5545 has it.
 *
 * The rule expands in UTC, whole seconds. The caller stores `dtstart` in UTC
 * and the frontend renders in the organiser-chosen `timezone`.
 */
export const expandRRule = (
  rule: ParsedRRule,
  dtstart: Temporal.Instant,
  maxThrough: Temporal.Instant,
): Temporal.Instant[] => {
  const upper = Math.min(rule.until?.epochMilliseconds ?? Infinity, maxThrough.epochMilliseconds);
  const targetCount = rule.count ?? MAX_SERIES_INSTANCES;
  const first = dtstart.toZonedDateTimeISO("UTC");
  const out: Temporal.Instant[] = [];

  if (upper < dtstart.epochMilliseconds) return out;

  if (rule.freq === "WEEKLY") {
    const startDay = first.dayOfWeek % 7;
    const daysOfWeek = rule.byDay ?? [startDay];
    const sunday = first.subtract({ days: startDay }).round({
      smallestUnit: "second",
      roundingMode: "floor",
    });

    for (let step = 0; step <= MAX_EXPANSION_STEPS; step++) {
      for (const dow of daysOfWeek) {
        const candidate = sunday.add({ days: step * 7 * rule.interval + dow }).toInstant();
        if (candidate.epochMilliseconds < dtstart.epochMilliseconds) continue;
        if (candidate.epochMilliseconds > upper) return out;
        out.push(candidate);
        if (out.length >= targetCount) return out;
      }
    }
    return out;
  }

  for (let step = 0; step <= MAX_EXPANSION_STEPS; step++) {
    const month = first.add({ months: step * rule.interval });
    if (month.epochMilliseconds > upper) return out;
    if (month.day !== first.day) continue;
    out.push(month.toInstant());
    if (out.length >= targetCount) return out;
  }
  return out;
};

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

const TitleString = Schema.NonEmptyString.check(Schema.isMaxLength(200));
const DescriptionString = Schema.String.check(Schema.isMaxLength(5000));
const LocationString = Schema.String.check(Schema.isMaxLength(500));
const VenueString = Schema.String.check(Schema.isMaxLength(500));
const CategoryString = Schema.String.check(Schema.isMaxLength(100));
const RRuleString = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));
const TimezoneString = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));

const CreateSeriesSchema = Schema.Struct({
  title: TitleString,
  description: Schema.optional(DescriptionString),
  location: Schema.optional(LocationString),
  venue: Schema.optional(VenueString),
  latitude: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 }))),
  longitude: Schema.optional(
    Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
  ),
  category: Schema.optional(CategoryString),
  imageUrl: Schema.optional(ValidUrl),
  durationMinutes: Schema.optional(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1, maximum: MAX_DURATION_MINUTES }),
    ),
  ),
  visibility: Schema.optional(VisibilityEnum),
  guestListVisibility: Schema.optional(GuestListVisibilityEnum),
  joinPolicy: Schema.optional(JoinPolicyEnum),
  allowInterested: Schema.optional(Schema.Boolean),
  commsChannels: Schema.optional(CommsChannelsSchema),
  rrule: RRuleString,
  dtstart: MomentFromString,
  timezone: Schema.optional(TimezoneString),
});

const UpdateSeriesScope = Schema.Literals(["this_and_following", "all_future"]);

const UpdateSeriesSchema = Schema.Struct({
  title: Schema.optional(TitleString),
  description: Schema.optional(DescriptionString),
  location: Schema.optional(LocationString),
  venue: Schema.optional(VenueString),
  latitude: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 }))),
  longitude: Schema.optional(
    Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
  ),
  category: Schema.optional(CategoryString),
  imageUrl: Schema.optional(ValidUrl),
  durationMinutes: Schema.optional(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1, maximum: MAX_DURATION_MINUTES }),
    ),
  ),
  visibility: Schema.optional(VisibilityEnum),
  guestListVisibility: Schema.optional(GuestListVisibilityEnum),
  joinPolicy: Schema.optional(JoinPolicyEnum),
  allowInterested: Schema.optional(Schema.Boolean),
  commsChannels: Schema.optional(CommsChannelsSchema),
  scope: Schema.optional(UpdateSeriesScope),
  from: Schema.optional(Schema.String),
});

interface CreatorInfo {
  createdByProfileId: string;
  createdByName: string | null;
  createdByAvatar: string | null;
}

const makeSeriesId = (): string => "srs_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

const makeInstanceId = (): string => "evt_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

const instancesOf = (
  series: EventSeries,
  starts: readonly Temporal.Instant[],
  now: Temporal.Instant,
): Event[] =>
  starts.map((start) => ({
    id: makeInstanceId(),
    title: series.title,
    description: series.description,
    location: series.location,
    venue: series.venue,
    venueId: null,
    latitude: series.latitude,
    longitude: series.longitude,
    category: series.category,
    startTime: start,
    endTime: series.durationMinutes ? after(start, series.durationMinutes * 60_000) : null,
    status: "upcoming",
    imageUrl: series.imageUrl,
    priceAmount: null,
    priceCurrency: null,
    visibility: series.visibility,
    guestListVisibility: series.guestListVisibility,
    joinPolicy: series.joinPolicy,
    allowInterested: series.allowInterested,
    commsChannels: series.commsChannels,
    chatId: null,
    seriesId: series.id,
    instanceOverride: false,
    createdByProfileId: series.createdByProfileId,
    createdByName: series.createdByName,
    createdByAvatar: series.createdByAvatar,
    cancelledAt: null,
    hardDeleteAt: null,
    cancellationReason: null,
    createdAt: now,
    updatedAt: now,
  }));

const writeSeries = async (
  db: DbService["db"],
  series: EventSeries,
  instances: readonly Event[],
): Promise<void> => {
  const template = db.insert(eventSeries).values(series);
  if (instances.length === 0) {
    await template;
    return;
  }
  const rows = insertManyViaJsonEach(events, instances);
  if (canBatch(db)) {
    await db.batch([template, db.run(rows) as BatchItem<"sqlite">]);
    return;
  }
  await template;
  try {
    await db.run(rows);
  } catch (cause) {
    await db.delete(eventSeries).where(eq(eventSeries.id, series.id));
    throw cause;
  }
};

/**
 * Creates a series and every instance its rule reaches within five years, as
 * one write: a series is stored with all of its instances or not at all.
 *
 * The answer holds the times as the whole seconds the rows store.
 */
export const createSeries = (
  data: unknown,
  creator: CreatorInfo,
): Effect.Effect<
  { series: EventSeries; instances: Event[] },
  ValidationError | SeriesRRuleInvalid | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const validated = yield* Schema.decodeUnknownEffect(CreateSeriesSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    if (validated.dtstart.epochMilliseconds <= currentTime().epochMilliseconds) {
      return yield* Effect.fail(new ValidationError({ cause: "dtstart must be in the future" }));
    }
    const latestEndMs =
      validated.dtstart.epochMilliseconds + CREATE_HORIZON_MS + MAX_DURATION_MINUTES * 60_000;
    if (latestEndMs > LAST_MOMENT.epochMilliseconds) {
      return yield* Effect.fail(new ValidationError({ cause: "dtstart is too far in the future" }));
    }

    const parsed = yield* parseRRule(validated.rrule, validated.dtstart);

    const dtstart = wholeSecond(validated.dtstart);
    const starts = expandRRule(parsed, dtstart, after(dtstart, CREATE_HORIZON_MS));
    const now = wholeSecond(currentTime());
    const series: EventSeries = {
      id: makeSeriesId(),
      title: validated.title,
      description: validated.description ?? null,
      location: validated.location ?? null,
      venue: validated.venue ?? null,
      latitude: validated.latitude ?? null,
      longitude: validated.longitude ?? null,
      category: validated.category ?? null,
      imageUrl: validated.imageUrl ?? null,
      durationMinutes: validated.durationMinutes ?? null,
      visibility: validated.visibility ?? "public",
      guestListVisibility: validated.guestListVisibility ?? "public",
      joinPolicy: validated.joinPolicy ?? "open",
      allowInterested: validated.allowInterested ?? true,
      commsChannels: JSON.stringify(validated.commsChannels ?? ["email"]),
      rrule: validated.rrule,
      dtstart,
      until: parsed.until === null ? null : wholeSecond(parsed.until),
      materializedThrough: starts.at(-1) ?? dtstart,
      timezone: validated.timezone ?? "UTC",
      status: "active",
      chatId: null,
      createdByProfileId: creator.createdByProfileId,
      createdByName: creator.createdByName,
      createdByAvatar: creator.createdByAvatar,
      createdAt: now,
      updatedAt: now,
    };
    const instances = instancesOf(series, starts, now);

    yield* Effect.tryPromise({
      try: () => writeSeries(db, series, instances),
      catch: (cause) => {
        metricSeriesInstancesMaterialized(instances.length, "create", "error");
        return new DatabaseError({ cause });
      },
    }).pipe(Effect.tapError((e) => Effect.logError("series.create failed", e)));

    metricSeriesInstancesMaterialized(instances.length, "create", "ok");
    metricSeriesCreated(series.category, parsed.until !== null);
    return { series, instances };
  }).pipe(Effect.withSpan("pulse.series.create"));

export const getSeries = (
  id: string,
): Effect.Effect<EventSeries, SeriesNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<EventSeries[]> =>
        db.select().from(eventSeries).where(eq(eventSeries.id, id)).limit(1) as Promise<
          EventSeries[]
        >,
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.tapError((e) => Effect.logError("series.get failed", e)));
    if (rows.length === 0) return yield* Effect.fail(new SeriesNotFound({ id }));
    return rows[0]!;
  }).pipe(Effect.withSpan("pulse.series.get"));

export const listInstances = (
  seriesId: string,
  opts: { scope?: "past" | "upcoming" | "all"; viewerId: string | null; limit?: number } = {
    viewerId: null,
  },
): Effect.Effect<Event[], SeriesNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const now = currentTime();
    const scope = opts.scope ?? "upcoming";
    const limit = opts.limit ? Math.min(Math.max(1, opts.limit), 500) : 100;

    const visibilityClause = opts.viewerId
      ? or(eq(events.visibility, "public"), eq(events.createdByProfileId, opts.viewerId))
      : eq(events.visibility, "public");

    const timeClause =
      scope === "all"
        ? undefined
        : scope === "past"
          ? lt(events.startTime, now)
          : gte(events.startTime, now);

    const filters = [eq(events.seriesId, seriesId), visibilityClause];
    if (timeClause) filters.push(timeClause);

    const rows = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db
          .select()
          .from(events)
          .where(and(...filters))
          .orderBy(events.startTime)
          .limit(limit) as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.tapError((e) => Effect.logError("series.list_instances failed", e)));

    if (rows.length === 0) {
      yield* getSeries(seriesId);
      return [];
    }
    return yield* applyTransitions(rows);
  }).pipe(Effect.withSpan("pulse.series.list_instances"));

export const updateSeries = (
  id: string,
  data: unknown,
  requestingProfileId: string | null,
): Effect.Effect<
  { series: EventSeries; updated: number },
  SeriesNotFound | NotEventOwner | ValidationError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const existing = yield* getSeries(id);
    if (existing.createdByProfileId !== requestingProfileId) {
      metricSeriesUpdated("all_future", "forbidden");
      return yield* Effect.fail(new NotEventOwner({ id }));
    }
    if (existing.status === "cancelled") {
      metricSeriesUpdated("all_future", "conflict");
      return yield* Effect.fail(new ValidationError({ cause: "series is cancelled" }));
    }

    const validated = yield* Schema.decodeUnknownEffect(UpdateSeriesSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const scope = (validated.scope ?? "all_future") as "this_and_following" | "all_future";
    const now = currentTime();
    const { commsChannels, scope: _scope, from, ...templateRest } = validated;
    const templateUpdate: Partial<NewEventSeries> = {
      ...templateRest,
      updatedAt: now,
    };
    if (commsChannels) templateUpdate.commsChannels = JSON.stringify(commsChannels);

    let cutoff = now;
    if (scope === "this_and_following" && from) {
      const anchor = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ startTime: events.startTime })
            .from(events)
            .where(and(eq(events.id, from), eq(events.seriesId, id)))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (anchor.length === 0) {
        metricSeriesUpdated("this_and_following", "validation_error");
        return yield* Effect.fail(
          new ValidationError({ cause: "from is not an instance of this series" }),
        );
      }
      cutoff = anchor[0]!.startTime;
    }

    const written = yield* Effect.tryPromise({
      try: (): Promise<EventSeries[]> =>
        db
          .update(eventSeries)
          .set(templateUpdate)
          .where(and(eq(eventSeries.id, id), ne(eventSeries.status, "cancelled")))
          .returning() as Promise<EventSeries[]>,
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.tapError((e) => Effect.logError("series.update template failed", e)));
    const fresh = written[0];
    if (!fresh) {
      metricSeriesUpdated(scope, "conflict");
      return yield* Effect.fail(new ValidationError({ cause: "series is cancelled" }));
    }

    const instanceUpdate: Partial<typeof events.$inferInsert> = {};
    if (templateRest.title !== undefined) instanceUpdate.title = templateRest.title;
    if (templateRest.description !== undefined) {
      instanceUpdate.description = templateRest.description;
    }
    if (templateRest.location !== undefined) instanceUpdate.location = templateRest.location;
    if (templateRest.venue !== undefined) instanceUpdate.venue = templateRest.venue;
    if (templateRest.latitude !== undefined) instanceUpdate.latitude = templateRest.latitude;
    if (templateRest.longitude !== undefined) instanceUpdate.longitude = templateRest.longitude;
    if (templateRest.category !== undefined) instanceUpdate.category = templateRest.category;
    if (templateRest.imageUrl !== undefined) instanceUpdate.imageUrl = templateRest.imageUrl;
    if (templateRest.visibility !== undefined) instanceUpdate.visibility = templateRest.visibility;
    if (templateRest.guestListVisibility !== undefined) {
      instanceUpdate.guestListVisibility = templateRest.guestListVisibility;
    }
    if (templateRest.joinPolicy !== undefined) instanceUpdate.joinPolicy = templateRest.joinPolicy;
    if (templateRest.allowInterested !== undefined) {
      instanceUpdate.allowInterested = templateRest.allowInterested;
    }
    if (commsChannels) instanceUpdate.commsChannels = JSON.stringify(commsChannels);

    const updatedRows = yield* Effect.tryPromise({
      try: () =>
        db
          .update(events)
          .set({ ...instanceUpdate, updatedAt: now })
          .where(
            and(
              eq(events.seriesId, id),
              eq(events.instanceOverride, false),
              gte(events.startTime, cutoff),
              isNull(events.hardDeleteAt),
              or(isNull(events.cancellationReason), eq(events.cancellationReason, "organiser")),
              ne(events.status, "cancelled"),
            ),
          )
          .returning({ id: events.id }),
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.tapError((e) => Effect.logError("series.update instances failed", e)));

    metricSeriesUpdated(scope === "this_and_following" ? "this_and_following" : "all_future", "ok");
    return { series: fresh, updated: updatedRows.length };
  }).pipe(Effect.withSpan("pulse.series.update"));

/**
 * True of a series the host's leave cancelled and nothing has changed since:
 * an event the leave cancelled carries the second of the series' own last
 * write. The leave writes both in one second, and {@link cancelSeries} moves
 * the series on, so a series the host cancelled is never one of these.
 */
export const closedByLeave = (db: DbService["db"]): SQL | undefined =>
  and(
    eq(eventSeries.status, "cancelled"),
    exists(
      db
        .select({ one: sql`1` })
        .from(events)
        .where(
          and(
            eq(events.seriesId, eventSeries.id),
            eq(events.cancellationReason, "host_left"),
            isNotNull(events.hardDeleteAt),
            sql`${events.cancelledAt} = ${eventSeries.updatedAt}`,
          ),
        ),
    ),
  );

/**
 * Cancels a series and its future instances for the organiser.
 *
 * On a series already cancelled it takes over only the future instances a
 * pending leave cancelled, and moves the series' own time past the second of
 * that leave, so a restore brings neither back.
 *
 * Each statement decides from the series as it is when it runs, and the
 * instances go before the series closes: a leave or a restore that lands after
 * this request's read changes what is left to cancel, never whether it is.
 */
export const cancelSeries = (
  id: string,
  requestingProfileId: string | null,
): Effect.Effect<{ cancelled: number }, SeriesNotFound | NotEventOwner | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const existing = yield* getSeries(id);
    if (existing.createdByProfileId !== requestingProfileId) {
      metricSeriesCancelled("forbidden");
      return yield* Effect.fail(new NotEventOwner({ id }));
    }

    const now = currentTime();
    const nowSec = toEpochSeconds(now);
    const seriesIsOpen = exists(
      db
        .select({ one: sql`1` })
        .from(eventSeries)
        .where(and(eq(eventSeries.id, id), ne(eventSeries.status, "cancelled"))),
    );
    const instances = db
      .update(events)
      .set({
        status: "cancelled",
        cancelledAt: sql`COALESCE(${events.cancelledAt}, ${nowSec})`,
        cancellationReason: "organiser",
        updatedAt: now,
      })
      .where(
        and(
          eq(events.seriesId, id),
          gt(events.startTime, now),
          or(
            eq(events.cancellationReason, "host_left"),
            and(ne(events.status, "cancelled"), seriesIsOpen),
          ),
        ),
      )
      .returning({ id: events.id });
    const close = db
      .update(eventSeries)
      .set({
        status: "cancelled",
        updatedAt: sql`CASE WHEN ${eventSeries.status} = 'cancelled' THEN max(${nowSec}, ${eventSeries.updatedAt} + 1) ELSE ${nowSec} END`,
      })
      .where(
        and(eq(eventSeries.id, id), or(ne(eventSeries.status, "cancelled"), closedByLeave(db))),
      );
    const cancelled = yield* Effect.tryPromise({
      try: async () => {
        if (canBatch(db)) {
          const [rows] = await db.batch([instances, close]);
          return rows.length;
        }
        const rows = await instances;
        await close;
        return rows.length;
      },
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.tapError((e) => Effect.logError("series.cancel failed", e)));

    metricSeriesCancelled("ok");
    return { cancelled };
  }).pipe(Effect.withSpan("pulse.series.cancel"));
