import { eventComms, type EventComm, events, type Event } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { desc, eq } from "drizzle-orm";
import { Data, Effect, Schema } from "effect";

import { currentTime } from "../lib/clock";
import { metricCommsBlastSent } from "../metrics";
import { EventNotFound } from "./events";

class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

class ValidationError extends Data.TaggedError("ValidationError")<{
  readonly cause: unknown;
}> {}

class NotEventOwner extends Data.TaggedError("NotEventOwner")<{
  readonly eventId: string;
}> {}

export const CommsChannelSchema = Schema.Literals(["sms", "email"]);
type CommsChannel = Schema.Schema.Type<typeof CommsChannelSchema>;

export const CommsChannelsSchema = Schema.Array(CommsChannelSchema).check(
  Schema.isMinLength(1),
  Schema.makeFilter((channels) =>
    new Set(channels).size === channels.length
      ? undefined
      : "commsChannels must not contain duplicates",
  ),
);

const SendBlastSchema = Schema.Struct({
  channels: CommsChannelsSchema,
  body: Schema.NonEmptyString.check(Schema.isMaxLength(1600)),
});

const genCommId = () => "evtcomm_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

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

/**
 * Parses the JSON-encoded commsChannels column. Falls back to ["email"] on
 * malformed input rather than throwing — the column default is safe and
 * anything else is an invariant violation we don't want to block reads on.
 */
export const parseCommsChannels = (raw: string | null): CommsChannel[] => {
  if (!raw) return ["email"];
  try {
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.every((c) => c === "sms" || c === "email") &&
      parsed.length > 0
    ) {
      return parsed as CommsChannel[];
    }
  } catch {}
  return ["email"];
};

/**
 * Records a blast in the append-only log. The actual sending is STUBBED —
 * `sentAt` is filled immediately with the current timestamp; no external
 * SMS/email provider is invoked. When real providers land, this function
 * becomes a queue write and delivery confirmation fills `sentAt` later.
 *
 * Only the organiser may blast.
 */
export const sendBlast = (
  eventId: string,
  organiserId: string,
  data: unknown,
): Effect.Effect<
  { blasts: EventComm[] },
  EventNotFound | NotEventOwner | ValidationError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const validated = yield* Schema.decodeUnknownEffect(SendBlastSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const event = yield* loadEvent(eventId);
    if (event.createdByProfileId !== organiserId) {
      return yield* Effect.fail(new NotEventOwner({ eventId }));
    }

    const { db } = yield* Db;
    const now = currentTime();
    const rows: EventComm[] = validated.channels.map((channel) => ({
      id: genCommId(),
      eventId,
      channel,
      body: validated.body,
      sentByProfileId: organiserId,
      sentAt: now,
      createdAt: now,
    }));

    yield* Effect.tryPromise({
      try: () => db.insert(eventComms).values(rows),
      catch: (cause) => new DatabaseError({ cause }),
    });

    const bodyBytes = new TextEncoder().encode(validated.body).length;
    for (const row of rows) {
      metricCommsBlastSent(row.channel, bodyBytes, "ok");
    }

    return { blasts: rows };
  }).pipe(Effect.withSpan("comms.blast.send"));

/**
 * Returns the most recent N blasts for an event (any channel). Used by the
 * `CommsSummary` component on the event detail page.
 */
export const listBlasts = (
  eventId: string,
  options: {
    limit?: number;
    /**
     * The event row, when the caller has read it: the read here, and its 404,
     * are skipped.
     */
    event?: Event;
  } = {},
): Effect.Effect<EventComm[], EventNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    if (options.event?.id !== eventId) yield* loadEvent(eventId);
    const { db } = yield* Db;
    const clamped = Math.min(Math.max(1, options.limit ?? 10), 50);
    return yield* Effect.tryPromise({
      try: (): Promise<EventComm[]> =>
        db
          .select()
          .from(eventComms)
          .where(eq(eventComms.eventId, eventId))
          .orderBy(desc(eventComms.createdAt))
          .limit(clamped) as Promise<EventComm[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
  }).pipe(Effect.withSpan("comms.blast.list"));
