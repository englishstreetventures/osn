import { Effect, Schema } from "effect";

import { TIMEFRAME_BUCKETS } from "../lib/checklist-buckets";
import type { TimeframeBucket } from "../lib/checklist-buckets";
import { isKnownTimeZone, parseWallTime } from "../lib/event-time";
import { MAX_RUN_OFFSET_MINUTES } from "../lib/run-time";

export const MAX_TITLE_CHARS = 200;
const MAX_NOTES_CHARS = 2000;

const bucketKeys = TIMEFRAME_BUCKETS.map((b) => b.key) as [TimeframeBucket, ...TimeframeBucket[]];
const TimeframeBucketSchema = Schema.Literals(bucketKeys);

const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TITLE_CHARS));
const Notes = Schema.String.check(Schema.isMaxLength(MAX_NOTES_CHARS));
const DueAt = Schema.String.check(Schema.isMaxLength(32));
const Status = Schema.Literals(["open", "done"]);

export const CreateTaskBody = Schema.Struct({
  title: Title,
  timeframeBucket: TimeframeBucketSchema,
  notes: Schema.NullOr(Notes).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
  dueAt: Schema.NullOr(DueAt).pipe(Schema.withDecodingDefaultType(Effect.succeed(null))),
});
export type CreateTaskBody = Schema.Schema.Type<typeof CreateTaskBody>;

const WallClock = Schema.String.check(
  Schema.makeFilter((s: string) =>
    s.length <= 32 && parseWallTime(s) !== null ? undefined : "Not a date and time",
  ),
);
const RunTimezone = Schema.String.check(
  Schema.makeFilter((s: string) =>
    s.length <= 64 && isKnownTimeZone(s) ? undefined : "Not a time zone",
  ),
);
const RunEventId = Schema.NonEmptyString.check(Schema.isMaxLength(64));
const RunOffsetMinutes = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: -MAX_RUN_OFFSET_MINUTES, maximum: MAX_RUN_OFFSET_MINUTES }),
);

/**
 * A task's whole run time, replaced at once, so no write can leave half of
 * one (a time without its zone, a link without its offset, a link beside a
 * fixed time):
 *  - `fixed` — a date and time in `timezone`, unlinked;
 *  - `offset` — linked to `eventId`, `offsetMinutes` from its start;
 *  - `clock` — linked to `eventId` at a date and time on the event's clock,
 *    which the service turns into an offset from the event's start.
 * A key the kind does not take is ignored.
 */
export const RunTimePatch = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("fixed"), at: WallClock, timezone: RunTimezone }),
  Schema.Struct({
    kind: Schema.Literal("offset"),
    eventId: RunEventId,
    offsetMinutes: RunOffsetMinutes,
  }),
  Schema.Struct({ kind: Schema.Literal("clock"), eventId: RunEventId, at: WallClock }),
]);
export type RunTimePatch = Schema.Schema.Type<typeof RunTimePatch>;

export const UpdateTaskBody = Schema.Struct({
  title: Schema.optional(Title),
  timeframeBucket: Schema.optional(TimeframeBucketSchema),
  notes: Schema.optional(Schema.NullOr(Notes)),
  dueAt: Schema.optional(Schema.NullOr(DueAt)),
  status: Schema.optional(Status),
  sortOrder: Schema.optional(Schema.Number),
  runTime: Schema.optional(Schema.NullOr(RunTimePatch)),
});
export type UpdateTaskBody = Schema.Schema.Type<typeof UpdateTaskBody>;

export const AssigneeHostId = Schema.NonEmptyString.check(Schema.isMaxLength(64));

export const ReorderTasksBody = Schema.Struct({
  timeframeBucket: TimeframeBucketSchema,
  orderedIds: Schema.Array(Schema.NonEmptyString).check(Schema.isMaxLength(500)),
});
export type ReorderTasksBody = Schema.Schema.Type<typeof ReorderTasksBody>;

const TemplateItemKeys = Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(64))).check(
  Schema.isMaxLength(100),
);

/** `items` get their due date and `undated` get none. A key in both is added
 *  once, undated. */
export const ApplyTemplateBody = Schema.Struct({
  items: TemplateItemKeys,
  undated: Schema.optional(TemplateItemKeys),
});
export type ApplyTemplateBody = Schema.Schema.Type<typeof ApplyTemplateBody>;
