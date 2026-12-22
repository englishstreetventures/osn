import { Temporal } from "@shared/temporal";
import { Data, Effect, Schema } from "effect";

import {
  DeletionRecord,
  type DeletionRecordKind,
  type R2BucketLike,
  recordSubjectTag,
} from "./deletion-records";

/** One page of a listing, as R2 answers it. */
export interface DeletionRecordListing {
  readonly objects: ReadonlyArray<{ readonly key: string }>;
  readonly truncated: boolean;
  readonly cursor?: string;
}

/** What a replay needs of the product's deletion-record bucket: R2's own calls. */
export interface DeletionRecordBucket extends R2BucketLike {
  list(options: {
    prefix?: string;
    startAfter?: string;
    cursor?: string;
    limit?: number;
  }): Promise<DeletionRecordListing>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  head(key: string): Promise<{ readonly uploaded: Pick<Date, "getTime"> } | null>;
}

/**
 * A bucket kept in this process, listing as R2 does (keys in order, `prefix`,
 * `startAfter` exclusive, `limit`, an opaque `cursor`): tests, and the Bun dev
 * server, which has no R2.
 */
export function memoryDeletionRecordBucket(): DeletionRecordBucket {
  const objects = new Map<string, { body: string; uploaded: Pick<Date, "getTime"> }>();
  return {
    put: async (key, value) => {
      const ms = Temporal.Now.instant().epochMilliseconds;
      objects.set(key, { body: value, uploaded: { getTime: () => ms } });
      return {};
    },
    delete: async (key) => {
      objects.delete(key);
    },
    get: async (key) => {
      const object = objects.get(key);
      return object === undefined ? null : { text: async () => object.body };
    },
    head: async (key) => {
      const object = objects.get(key);
      return object === undefined ? null : { uploaded: object.uploaded };
    },
    list: async ({ prefix = "", startAfter, cursor, limit = 1_000 }) => {
      const after = cursor ?? startAfter;
      const keys = [...objects.keys()]
        .filter((key) => key.startsWith(prefix) && (after === undefined || key > after))
        .toSorted();
      const page = keys.slice(0, limit);
      const listed = page.map((key) => ({ key }));
      return keys.length > page.length
        ? { objects: listed, truncated: true, cursor: page[page.length - 1] }
        : { objects: listed, truncated: false };
    },
  };
}

/**
 * The most records one replay call reads. Each is one R2 read; with its
 * listings ({@link REPLAY_MAX_LISTS}), its D1 statements and its few other R2
 * calls, a call stays under 780 of the 1,000 subrequests to Cloudflare's
 * services one invocation may make. A window that needs more is refused rather
 * than read in part: steps of different subjects touch the same rows, so the
 * window's end state comes only from all of it. The records of one subject
 * whose newest alone decides count as one.
 */
export const REPLAY_MAX_RECORDS = 700;

/** The most listings of 1,000 keys one replay call makes; a longer window is refused. */
export const REPLAY_MAX_LISTS = 20;

/**
 * How far before the restore point the window starts. A record's time is
 * taken before its write to the bucket and its database write, which can take
 * up to the store's 5-second timeout and a batch longer.
 */
export const REPLAY_LOOKBACK_MS = 60_000;

/**
 * How old a restore point a replay takes: 31 days, the records' lifecycle,
 * less the lookback minute and the operator workflow's 60-minute run, so no
 * record in the window reaches its lifecycle while a run reads it.
 */
export const REPLAY_MAX_AGE_MS = 31 * 86_400_000 - REPLAY_LOOKBACK_MS - 60 * 60_000;

const LIST_PAGE = 1_000;
const RECORDS = "records/";
const KEY = /^records\/(\d{13})-([a-z_]+)-([0-9a-f]{32})\.json$/;

/**
 * One record in the window: read, or `record: null` when its body could not be
 * read. `older` counts the records of its subject before it that were not
 * read, since the newest alone decides: whatever becomes of this record
 * becomes of them.
 */
export interface WindowEntry {
  readonly key: string;
  /** The time and kind the key names, which a body that cannot be read still has. */
  readonly at: number;
  readonly kind: string;
  readonly record: DeletionRecord | null;
  readonly older: number;
}

/** The window needs more reads, or more listings, than one call makes. `records` is how many it had found. */
export class ReplayWindowTooLarge extends Data.TaggedError("ReplayWindowTooLarge")<{
  readonly records: number;
}> {}

/** The bucket failed or refused a listing or a read. */
export class ReplayStoreError extends Data.TaggedError("ReplayStoreError")<{
  readonly op: "list" | "get" | "head" | "put" | "delete";
}> {}

const pad13 = (ms: number): string => String(Math.max(0, Math.trunc(ms))).padStart(13, "0");

const decode = Schema.decodeUnknownOption(DeletionRecord, { onExcessProperty: "error" });

function readBody(text: string, at: number, kind: string): DeletionRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const record = decode(parsed);
  if (record._tag === "None") return null;
  return record.value.at === at && record.value.kind === kind ? record.value : null;
}

interface SubjectInWindow {
  readonly newest: string;
  readonly older: ReadonlyArray<string>;
}

const readEntry = (
  bucket: DeletionRecordBucket,
  key: string,
  older: number,
): Effect.Effect<WindowEntry, ReplayStoreError> =>
  Effect.gen(function* () {
    const parts = KEY.exec(key);
    const at = parts === null ? 0 : Number(parts[1]);
    const kind = parts?.[2] ?? "";
    if (parts === null) return { key, at, kind, record: null, older };
    const object = yield* Effect.tryPromise({
      try: () => bucket.get(key),
      catch: () => new ReplayStoreError({ op: "get" }),
    });
    if (object === null) return { key, at, kind, record: null, older };
    const text = yield* Effect.tryPromise({
      try: () => object.text(),
      catch: () => new ReplayStoreError({ op: "get" }),
    });
    return { key, at, kind, record: readBody(text, at, kind), older };
  });

const keyTime = (key: string): number | null => {
  const parts = KEY.exec(key);
  return parts === null ? null : Number(parts[1]);
};

/**
 * Every record from a minute before `sinceMs` to just before `untilMs` (the
 * minute the restore finished), in key order (time order). The bounds are
 * the run's inputs, so every call of a run reads the same set, and no record
 * of the live traffic after the restore is read. Lists `records/` only, so
 * nothing else the bucket holds is read as a record. A body that is missing,
 * not JSON, not a record, or not the record its key names (another kind or
 * time) is kept with `record: null`, so the replay can name it to the
 * operator and hold what it might change.
 *
 * For the kinds whose newest record alone decides, only a subject's newest is
 * read, with a count of those before it. When that one cannot be read, the one
 * before it is read in its place, if the call has a read left; no further.
 */
export const readReplayWindow = (
  bucket: DeletionRecordBucket,
  bounds: { readonly sinceMs: number; readonly untilMs: number },
  options: {
    readonly pageSize?: number;
    readonly maxRecords?: number;
    readonly maxLists?: number;
  } = {},
): Effect.Effect<ReadonlyArray<WindowEntry>, ReplayWindowTooLarge | ReplayStoreError> =>
  Effect.gen(function* () {
    const pageSize = options.pageSize ?? LIST_PAGE;
    const maxRecords = options.maxRecords ?? REPLAY_MAX_RECORDS;
    const maxLists = options.maxLists ?? REPLAY_MAX_LISTS;
    const startAfter = `${RECORDS}${pad13(bounds.sinceMs - REPLAY_LOOKBACK_MS)}`;
    const subjects = new Map<string, string[]>();
    let listed = 0;
    let lists = 0;
    let cursor: string | undefined;
    let past = false;
    do {
      const page = yield* Effect.tryPromise({
        try: () =>
          bucket.list(
            cursor === undefined
              ? { prefix: RECORDS, startAfter, limit: pageSize }
              : { prefix: RECORDS, startAfter, limit: pageSize, cursor },
          ),
        catch: () => new ReplayStoreError({ op: "list" }),
      });
      lists += 1;
      for (const object of page.objects) {
        const at = keyTime(object.key);
        if (at !== null && at >= bounds.untilMs) {
          past = true;
          break;
        }
        const subject = recordSubjectTag(object.key) ?? object.key;
        const keys = subjects.get(subject);
        if (keys === undefined) subjects.set(subject, [object.key]);
        else keys.push(object.key);
        listed += 1;
      }
      cursor = !past && page.truncated ? page.cursor : undefined;
      if (subjects.size > maxRecords || (cursor !== undefined && lists >= maxLists)) {
        return yield* Effect.fail(new ReplayWindowTooLarge({ records: listed }));
      }
    } while (cursor !== undefined);

    let readsLeft = maxRecords - subjects.size;
    const read = yield* Effect.forEach(
      [...subjects.values()].map((keys): SubjectInWindow => ({
        newest: keys.at(-1)!,
        older: keys.slice(0, -1),
      })),
      ({ newest, older }) =>
        Effect.gen(function* () {
          const entry = yield* readEntry(bucket, newest, older.length);
          const before = older.at(-1);
          if (entry.record !== null || before === undefined || readsLeft <= 0) return [entry];
          readsLeft -= 1;
          return [yield* readEntry(bucket, before, older.length - 1), { ...entry, older: 0 }];
        }),
      { concurrency: 6 },
    );
    return read.flat().toSorted(byKey);
  });

/** A record read, with the key it is kept under. */
export interface ReadRecord<R extends DeletionRecord = DeletionRecord> {
  readonly key: string;
  readonly record: R;
}

/** The records that name one subject (an account, a wedding, a guest), in key order. */
export interface ReplaySubject<R extends DeletionRecord = DeletionRecord> {
  readonly id: string;
  readonly records: ReadonlyArray<ReadRecord<R>>;
  /** The key of its newest record: where the subject sorts. */
  readonly latestKey: string;
}

const byKey = (a: { readonly key: string }, b: { readonly key: string }): number =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

/** Groups records by the subject `subjectOf` names, each subject after those whose newest record is older. */
export function groupSubjects<R extends DeletionRecord>(
  entries: ReadonlyArray<ReadRecord<R>>,
  subjectOf: (record: R) => string,
): ReplaySubject<R>[] {
  const bySubject = new Map<string, ReadRecord<R>[]>();
  for (const entry of entries.toSorted(byKey)) {
    const id = subjectOf(entry.record);
    const list = bySubject.get(id) ?? [];
    list.push(entry);
    bySubject.set(id, list);
  }
  return [...bySubject]
    .map(([id, records]) => ({ id, records, latestKey: records[records.length - 1]!.key }))
    .toSorted((a, b) => (a.latestKey < b.latestKey ? -1 : 1));
}

/**
 * Where a call stopped: the key of the first record it did not evaluate. A
 * key holds no id: a time, a kind and hex, part of it a digest for some kinds.
 */
export type ReplayCursor = string;

/** The cursor's form on the wire: a record key without its prefix and suffix. */
export const REPLAY_CURSOR_PATTERN = "^\\d{13}-[a-z_]{1,40}-[0-9a-f]{32}$";
const CURSOR = new RegExp(REPLAY_CURSOR_PATTERN);

export const encodeReplayCursor = (key: ReplayCursor): string =>
  key.slice(RECORDS.length, -".json".length);

/** The record key a cursor names, or null for anything that is not one. */
export const decodeReplayCursor = (value: string): ReplayCursor | null =>
  CURSOR.test(value) ? `${RECORDS}${value}.json` : null;

/**
 * The subjects a call still has to take: from the subject holding the
 * cursor's record, at that record, then every subject after it. Null when no
 * subject holds that record: the window is not the one the run began on, and
 * the run starts again (every step is safe to repeat).
 */
export function subjectsFrom<R extends DeletionRecord>(
  subjects: ReadonlyArray<ReplaySubject<R>>,
  cursor: ReplayCursor | null,
): ReadonlyArray<{ readonly subject: ReplaySubject<R>; readonly fromIndex: number }> | null {
  if (cursor === null) return subjects.map((subject) => ({ subject, fromIndex: 0 }));
  const at = subjects.findIndex((subject) => subject.records.some((r) => r.key === cursor));
  if (at < 0) return null;
  return subjects.slice(at).map((subject, index) => ({
    subject,
    fromIndex: index === 0 ? subject.records.findIndex((r) => r.key === cursor) : 0,
  }));
}

/**
 * What a replay did with one record: applied it, found nothing to change,
 * found the restored rows refuse it, or left it to the operator.
 */
export const REPLAY_OUTCOMES = ["applied", "unchanged", "refused", "needs_operator"] as const;
export type ReplayOutcome = (typeof REPLAY_OUTCOMES)[number];

export type ReplayCounts<K extends string> = Record<K, Record<ReplayOutcome, number>>;

export const emptyReplayCounts = <K extends string>(kinds: ReadonlyArray<K>): ReplayCounts<K> =>
  Object.fromEntries(
    kinds.map((kind) => [kind, Object.fromEntries(REPLAY_OUTCOMES.map((o) => [o, 0]))]),
  ) as ReplayCounts<K>;

/**
 * One thing the replay left to the operator: a record (its key, its kind,
 * why, as a fixed token, and the subject it names), or, on osn-api, a held
 * deletion job (its hold key, `kind: "held_job"`, why it is held, and the
 * account). The lists are kept in the product's own private bucket, beside the
 * records that already hold these ids, and read by the operator with their
 * own Cloudflare login; no answer, log or CI output carries them.
 */
export interface OperatorEntry {
  readonly key: string;
  readonly kind: DeletionRecordKind | string;
  readonly reason: string;
  /** The account, wedding or guest the entry names; null for a record that could not be read. */
  readonly subject: string | null;
}

/** Where the run `run` of a replay from `sinceMs` keeps its list. */
export const operatorListKey = (sinceMs: number, run: number): string =>
  `operator/${pad13(sinceMs)}-${pad13(run)}.json`;

/** Where osn-api keeps the list of every deletion job a replay holds. */
export const HOLDS_LIST_KEY = "operator/holds.json";

const OperatorList = Schema.Struct({
  v: Schema.Literal(1),
  entries: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      kind: Schema.String,
      reason: Schema.String,
      subject: Schema.NullOr(Schema.String),
    }),
  ),
});
const decodeList = Schema.decodeUnknownOption(OperatorList);

const parseList = (text: string) => {
  try {
    return decodeList(JSON.parse(text));
  } catch {
    return decodeList(null);
  }
};

const putList = (
  bucket: DeletionRecordBucket,
  key: string,
  entries: ReadonlyArray<OperatorEntry>,
): Effect.Effect<void, ReplayStoreError> =>
  Effect.tryPromise({
    try: () =>
      bucket.put(key, JSON.stringify({ v: 1, entries: entries.toSorted(byKey) }), {
        httpMetadata: { contentType: "application/json" },
      }),
    catch: () => new ReplayStoreError({ op: "put" }),
  }).pipe(Effect.asVoid);

/**
 * Updates a run's list with one call's results. The run's first call
 * (`fresh`) writes it whole; a later call reads it, drops the entries of every
 * record it evaluated, adds its own and writes it back. A later call that
 * finds no list, or one that does not parse, or whose read or write fails,
 * writes nothing and answers so: the operator starts a new run, whose list is
 * its own. A list is never deleted, empty or not; the lifecycle rule removes
 * it 31 days after its last write.
 */
export const updateOperatorList = (
  bucket: DeletionRecordBucket,
  key: string,
  update: {
    readonly fresh: boolean;
    readonly evaluated: ReadonlyArray<string>;
    readonly entries: ReadonlyArray<OperatorEntry>;
  },
): Effect.Effect<{ readonly written: boolean; readonly count: number }> =>
  Effect.gen(function* () {
    let kept: ReadonlyArray<OperatorEntry> = [];
    if (!update.fresh) {
      const object = yield* Effect.tryPromise({
        try: () => bucket.get(key),
        catch: () => new ReplayStoreError({ op: "get" }),
      });
      if (object === null) return { written: false, count: 0 };
      const text = yield* Effect.tryPromise({
        try: () => object.text(),
        catch: () => new ReplayStoreError({ op: "get" }),
      });
      const list = parseList(text);
      if (list._tag === "None") return { written: false, count: 0 };
      const evaluated = new Set(update.evaluated);
      kept = list.value.entries.filter((entry) => !evaluated.has(entry.key));
    }
    const entries = [...kept, ...update.entries];
    yield* putList(bucket, key, entries);
    return { written: true, count: entries.length };
  }).pipe(Effect.catchTag("ReplayStoreError", () => Effect.succeed({ written: false, count: 0 })));

/** Writes osn-api's list of held jobs whole; answers whether it was written. */
export const writeHoldsList = (
  bucket: DeletionRecordBucket,
  entries: ReadonlyArray<OperatorEntry>,
): Effect.Effect<boolean> =>
  putList(bucket, HOLDS_LIST_KEY, entries).pipe(
    Effect.as(true),
    Effect.catchTag("ReplayStoreError", () => Effect.succeed(false)),
  );

/**
 * The object whose presence in osn-api's deletion-record bucket stops its
 * deletion sweeps: the operator puts it before a restore and deletes it once
 * the replay has run, so no restored deletion job is purged before the
 * replay has held it. The bucket's lifecycle rule deletes it 31 days after it
 * was written.
 */
export const SWEEP_STOP_KEY = "sweep/stop";

/** How long the cron waits for the bucket to say whether the stop is there. */
export const SWEEP_STOP_TIMEOUT_MS = 5_000;

/** Whether the stop object is in the bucket, as the bucket answers. */
export const readSweepStop = (
  bucket: Pick<DeletionRecordBucket, "head">,
): Effect.Effect<{ readonly uploaded: Pick<Date, "getTime"> } | null, ReplayStoreError> =>
  Effect.tryPromise({
    try: () => bucket.head(SWEEP_STOP_KEY),
    catch: () => new ReplayStoreError({ op: "head" }),
  });

export type SweepStopState =
  | { readonly stopped: false }
  | { readonly stopped: true; readonly ageDays: number | null };

/**
 * Whether the deletion sweeps are stopped. No bucket (a composition that
 * binds none): not stopped. A bucket that fails or does not answer within
 * `timeoutMs`: stopped, since an erasure a run late can still be done and one
 * made after its withdrawal cannot be undone.
 */
export const sweepStopState = (
  bucket: Pick<DeletionRecordBucket, "head"> | undefined,
  nowMs: number,
  timeoutMs: number = SWEEP_STOP_TIMEOUT_MS,
): Effect.Effect<SweepStopState> =>
  bucket === undefined
    ? Effect.succeed({ stopped: false })
    : readSweepStop(bucket).pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () => Effect.fail(new ReplayStoreError({ op: "head" })),
        }),
        Effect.map((object): SweepStopState =>
          object === null
            ? { stopped: false }
            : {
                stopped: true,
                ageDays: Math.max(0, Math.floor((nowMs - object.uploaded.getTime()) / 86_400_000)),
              },
        ),
        Effect.catch(() => Effect.succeed<SweepStopState>({ stopped: true, ageDays: null })),
      );
