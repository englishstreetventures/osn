import { Cause, Data, Effect, Exit, Option, Schema } from "effect";

const Id = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/));
const MailboxHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
/**
 * An open action's id: `<app>:<kind>` and, for one item, its id. The app
 * contract holds every app's answers to it, so no answer a person can give
 * is one a record refuses.
 */
export const DELETION_ACTION_ID_PATTERN = /^[a-z]+:[a-z_]+(?::[A-Za-z0-9_-]{1,64})?$/;
/** A choice an open action offers: `transfer`, `successor`, `delete`, `cancel`. */
export const DELETION_CHOICE_PATTERN = /^[a-z_]{1,32}$/;
const ActionId = Schema.String.check(Schema.isPattern(DELETION_ACTION_ID_PATTERN));
const ChoiceToken = Schema.String.check(Schema.isPattern(DELETION_CHOICE_PATTERN));
const Millis = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 9_999_999_999_999 }),
);
const Seconds = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 9_999_999_999 }),
);
/** At most the fan-out bodies' own bound on an account's profiles. */
export const DELETION_RECORD_MAX_PROFILES = 100;
const ProfileIds = Schema.Array(Id).check(Schema.isMaxLength(DELETION_RECORD_MAX_PROFILES));

/**
 * The most seats one erasure outcome lists. The erasure bounds what one call
 * removes to fit (cire's `MAX_OWNED_WEDDINGS_PER_CALL` and
 * `MAX_LOWER_SEATS_PER_CALL`, pinned against this by a test), so an outcome is
 * never refused for its length after the erasure has committed.
 */
export const DELETION_RECORD_MAX_SEATS = 500;

const head = { v: Schema.Literal(1), at: Millis };

const AccountDeletionRequested = Schema.Struct({
  ...head,
  kind: Schema.Literal("account_deletion_requested"),
  accountId: Id,
  jobId: Id,
  hardDeleteAt: Seconds,
  deleteEverything: Schema.Boolean,
  choices: Schema.Array(
    Schema.Struct({
      action: ActionId,
      choice: ChoiceToken,
      successorProfileId: Schema.optionalKey(Id),
    }),
  ).check(Schema.isMaxLength(200)),
});

const AccountDeletionWithdrawn = Schema.Struct({
  ...head,
  kind: Schema.Literal("account_deletion_withdrawn"),
  accountId: Id,
  jobId: Schema.NullOr(Id),
});

const ProfileDeleted = Schema.Struct({
  ...head,
  kind: Schema.Literal("profile_deleted"),
  accountId: Id,
  profileId: Id,
});

const ErasureOutcome = Schema.Struct({
  deletedWeddings: Schema.Array(Id).check(Schema.isMaxLength(100)),
  removedSeats: Schema.Array(Schema.Struct({ weddingId: Id, profileId: Id })).check(
    Schema.isMaxLength(DELETION_RECORD_MAX_SEATS),
  ),
  unsettledWeddings: Schema.Array(Id).check(Schema.isMaxLength(100)),
  cleanUp: Schema.Literals(["done", "unsettled", "not_run"]),
  finished: Schema.Boolean,
  doneAt: Schema.optionalKey(Millis),
});
/**
 * What one erasure call did. `doneAt` is when its last batch had answered: a
 * replay takes no row written after it, which the call did not take either. An
 * outcome without one is an older record's, or never got its settle.
 */
export type ErasureOutcome = typeof ErasureOutcome.Type;

const OrganiserDataRemoved = Schema.Struct({
  ...head,
  kind: Schema.Literal("organiser_data_removed"),
  accountId: Id,
  profileIds: ProfileIds,
  deleteEverything: Schema.Boolean,
  deleteActions: Schema.Array(ActionId).check(Schema.isMaxLength(101)),
  outcome: Schema.optionalKey(ErasureOutcome),
});

const GuestLinksRemoved = Schema.Struct({
  ...head,
  kind: Schema.Literal("guest_links_removed"),
  accountId: Id,
  profileIds: ProfileIds,
  doneAt: Schema.optionalKey(Millis),
});

const CireDataErased = Schema.Struct({
  ...head,
  kind: Schema.Literal("cire_data_erased"),
  accountId: Id,
  profileIds: ProfileIds,
  deleteEverything: Schema.Boolean,
  deleteActions: Schema.Array(ActionId).check(Schema.isMaxLength(101)),
  outcome: Schema.optionalKey(ErasureOutcome),
});

const WeddingDeleted = Schema.Struct({
  ...head,
  kind: Schema.Literal("wedding_deleted"),
  weddingId: Id,
  profileId: Id,
});

const WeddingRestored = Schema.Struct({
  ...head,
  kind: Schema.Literal("wedding_restored"),
  weddingId: Id,
  profileId: Id,
});

const GuestEmailRemoved = Schema.Struct({
  ...head,
  kind: Schema.Literal("guest_email_removed"),
  weddingId: Id,
  guestId: Id,
});

const GuestUnsubscribed = Schema.Struct({
  ...head,
  kind: Schema.Literal("guest_unsubscribed"),
  weddingId: Id,
  mailbox: MailboxHash,
  osnAccountId: Schema.NullOr(Id),
});

const RsvpDigestStopped = Schema.Struct({
  ...head,
  kind: Schema.Literal("rsvp_digest_stopped"),
  weddingId: Id,
  profileId: Id,
});

const GuestUnlinked = Schema.Struct({
  ...head,
  kind: Schema.Literal("guest_unlinked"),
  weddingId: Id,
  guestId: Id,
  osnAccountId: Id,
});

const HouseholdCodeReplaced = Schema.Struct({
  ...head,
  kind: Schema.Literal("household_code_replaced"),
  weddingId: Id,
  familyId: Id,
});

const HouseholdCodesReminted = Schema.Struct({
  ...head,
  kind: Schema.Literal("household_codes_reminted"),
  weddingId: Id,
  codeStyle: Schema.NullOr(Schema.Literals(["simple", "secure"])),
  doneAt: Millis,
});

const VendorListingDeleted = Schema.Struct({
  ...head,
  kind: Schema.Literal("vendor_listing_deleted"),
  listingId: Id,
});

const AccountErased = Schema.Struct({
  ...head,
  kind: Schema.Literal("account_erased"),
  accountId: Id,
  profileIds: ProfileIds,
  outcome: Schema.optionalKey(ErasureOutcome),
});

export const DeletionRecord = Schema.Union([
  AccountDeletionRequested,
  AccountDeletionWithdrawn,
  ProfileDeleted,
  OrganiserDataRemoved,
  GuestLinksRemoved,
  CireDataErased,
  WeddingDeleted,
  WeddingRestored,
  GuestEmailRemoved,
  GuestUnsubscribed,
  RsvpDigestStopped,
  GuestUnlinked,
  HouseholdCodeReplaced,
  HouseholdCodesReminted,
  VendorListingDeleted,
  AccountErased,
]);
export type DeletionRecord = typeof DeletionRecord.Type;
export type DeletionRecordKind = DeletionRecord["kind"];

/** The store did not take the record: R2 failed or did not answer in time, or no bucket is bound. */
export class DeletionRecordWriteError extends Data.TaggedError("DeletionRecordWriteError")<{
  readonly kind: DeletionRecordKind;
  readonly reason: "failed" | "timeout" | "no_bucket";
  /** The record's key, which names no one: an operator removes a stray record by it. */
  readonly key?: string;
  /**
   * The put of a withdrawal, a guest's unsubscribe or unlink, a host's
   * stopped RSVP digest or a household's new code that did not answer in time
   * and may still land. Each goes ahead without its record (`neverBlocking`
   * for a withdrawal), so a record that lands is kept while the request
   * stands; `withDeletionRecord` deletes a withdrawal's once it lands if the
   * database refused the withdrawal.
   */
  readonly landing?: Promise<unknown>;
}> {}

/**
 * The record holds a value that is not an id, a time, a flag, a token or, for
 * a guest's unsubscribe, the mailbox's hash: a bug in its caller.
 */
export class DeletionRecordRefused extends Data.TaggedError("DeletionRecordRefused")<{
  readonly kind: string;
}> {}

/**
 * Where a record is kept: `records/<at, 13 digits>-<kind>-<32 hex>.json`.
 * Lexicographic order is time order. No id is in the key. The hex is random,
 * or `tag`, the 24 hex every record of one subject shares, and 8 random. The
 * `at` of a record put before its database write is taken before both, which
 * can take up to {@link DELETION_RECORD_TIMEOUT_MS} and a batch longer, so
 * whoever lists from a restore point starts a minute before it.
 */
export const recordKey = (record: DeletionRecord, tag = ""): string =>
  `records/${String(record.at).padStart(13, "0")}-${record.kind}-${`${tag}${crypto.randomUUID().replaceAll("-", "")}`.slice(0, 32)}.json`;

const subjectIds = (record: DeletionRecord): ReadonlyArray<string> | null => {
  switch (record.kind) {
    case "guest_email_removed":
      return [record.weddingId, record.guestId];
    case "guest_unsubscribed":
      return [record.weddingId, record.mailbox, record.osnAccountId ?? ""];
    case "rsvp_digest_stopped":
      return [record.weddingId, record.profileId];
    case "guest_unlinked":
      return [record.weddingId, record.guestId, record.osnAccountId];
    case "guest_links_removed":
      return [record.accountId, ...record.profileIds.toSorted()];
    case "household_code_replaced":
      return [record.weddingId, record.familyId];
    case "household_codes_reminted":
      return record.codeStyle === null ? null : [record.weddingId, record.codeStyle];
    default:
      return null;
  }
};

const TAGGED_KINDS: ReadonlySet<string> = new Set<DeletionRecordKind>([
  "guest_email_removed",
  "guest_unsubscribed",
  "rsvp_digest_stopped",
  "guest_unlinked",
  "guest_links_removed",
  "household_code_replaced",
  "household_codes_reminted",
]);

const TAG_HEX = 24;

const tagFor = (record: DeletionRecord): Effect.Effect<string | undefined> => {
  const ids = subjectIds(record);
  if (ids === null) return Effect.succeed(undefined);
  const named = new TextEncoder().encode(JSON.stringify([record.kind, ...ids]));
  return Effect.promise(() => crypto.subtle.digest("SHA-256", named)).pipe(
    Effect.map((digest) =>
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, TAG_HEX),
    ),
  );
};

const RECORD_KEY = /^records\/(\d{13})-([a-z_]+)-([0-9a-f]{32})\.json$/;

/**
 * What a record's key names: its time, its kind and its subject's tag; null for
 * a key of another form. Two records of one subject have the same tag, for the
 * kinds whose newest record alone decides what a replay does; it is null for
 * any other kind. A re-mint's subject is its wedding and its style, since the
 * newest of each style is read. A re-mint that failed, which is read whatever
 * comes after it, and a record written before keys had a tag each have a tag of
 * their own.
 */
export const readRecordKey = (
  key: string,
): { readonly at: number; readonly kind: string; readonly tag: string | null } | null => {
  const parts = RECORD_KEY.exec(key);
  if (parts === null) return null;
  const kind = parts[2]!;
  return {
    at: Number(parts[1]),
    kind,
    tag: TAGGED_KINDS.has(kind) ? `${kind}-${parts[3]!.slice(0, TAG_HEX)}` : null,
  };
};

/** The subject's tag in a record's key ({@link readRecordKey}), or null. */
export const recordSubjectTag = (key: string): string | null => readRecordKey(key)?.tag ?? null;

const encode = (record: DeletionRecord): Effect.Effect<string, DeletionRecordRefused> =>
  Schema.decodeUnknownEffect(DeletionRecord, { onExcessProperty: "error" })(record).pipe(
    Effect.map((valid) => JSON.stringify(valid)),
    Effect.mapError(() => new DeletionRecordRefused({ kind: String(record.kind) })),
  );

/** A record the store holds, by key. */
export interface Written {
  readonly key: string;
  readonly kind: DeletionRecordKind;
}

export interface DeletionRecordStore {
  readonly write: (
    record: DeletionRecord,
  ) => Effect.Effect<Written, DeletionRecordWriteError | DeletionRecordRefused>;
  /** Deletes a record whose request was not accepted after all. */
  readonly discard: (written: Written) => Effect.Effect<void, DeletionRecordWriteError>;
  /** Writes `record` over a record already written, under its key: the request's outcome. */
  readonly rewrite: (
    written: Written,
    record: DeletionRecord,
  ) => Effect.Effect<void, DeletionRecordWriteError | DeletionRecordRefused>;
  /**
   * Called once the request behind a record is accepted: deletes the older
   * records of the same subject this store wrote, for the kinds whose newest
   * record alone decides. Never fails: what stays, a replay leaves unread.
   */
  readonly accepted?: (written: Written) => Effect.Effect<void>;
}

/** What the R2 store needs of a bucket binding. */
export interface R2BucketLike {
  put(
    key: string,
    value: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<object | null>;
  delete(key: string): Promise<void>;
}

/** How long one R2 call may take before the request is refused. */
export const DELETION_RECORD_TIMEOUT_MS = 5_000;

const KEPT_WHEN_LATE: ReadonlySet<DeletionRecordKind> = new Set([
  "account_deletion_withdrawn",
  "wedding_restored",
  "guest_unsubscribed",
  "rsvp_digest_stopped",
  "guest_unlinked",
  "household_code_replaced",
  "household_codes_reminted",
]);

const MAX_SUBJECTS_REMEMBERED = 10_000;
const MAX_KEYS_REMEMBERED = 50;

interface SubjectKeys {
  accepted: string;
  readonly keys: Set<string>;
}

/**
 * The product's R2 bucket. A put that fails or does not answer in time is a
 * write error. A put that has not answered in time may still land, after its
 * request was refused, so its key is deleted once it settles. The put of a
 * request that goes ahead without its record is not: a withdrawal's, a guest's
 * unsubscribe's or unlink's, a stopped RSVP digest's, and a household's new
 * code's. Its error carries the put (`landing`), and `withDeletionRecord`
 * deletes the key once it lands only if a withdrawal was refused.
 *
 * It remembers the last 50 keys it wrote of a subject, for 10,000 subjects, so
 * that a repeat accepted takes the records before it away (`accepted`) in at
 * most that many deletes. Build it once for a Worker instance: a store built
 * for each request remembers nothing.
 */
export function r2DeletionRecordStore(
  bucket: R2BucketLike,
  options: { readonly timeoutMs?: number } = {},
): DeletionRecordStore {
  const timeoutMs = options.timeoutMs ?? DELETION_RECORD_TIMEOUT_MS;
  const subjects = new Map<string, SubjectKeys>();
  const remember = (tag: string, key: string): SubjectKeys => {
    const held = subjects.get(tag) ?? { accepted: "", keys: new Set<string>() };
    held.keys.add(key);
    if (held.keys.size > MAX_KEYS_REMEMBERED) {
      const [first] = held.keys;
      if (first !== undefined) held.keys.delete(first);
    }
    subjects.delete(tag);
    subjects.set(tag, held);
    if (subjects.size > MAX_SUBJECTS_REMEMBERED) {
      const [oldest] = subjects.keys();
      if (oldest !== undefined) subjects.delete(oldest);
    }
    return held;
  };
  const forget = (key: string): void => {
    const tag = recordSubjectTag(key);
    if (tag !== null) subjects.get(tag)?.keys.delete(key);
  };
  const call = <A>(
    kind: DeletionRecordKind,
    key: string,
    run: () => Promise<A>,
    late?: () => void,
    handBack = false,
  ) =>
    Effect.suspend(() => {
      const pending = run();
      return Effect.tryPromise({
        try: () => pending,
        catch: () => new DeletionRecordWriteError({ kind, reason: "failed", key }),
      }).pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            Effect.sync(() => {
              if (late) void pending.then(late, () => undefined);
            }).pipe(
              Effect.andThen(
                Effect.fail(
                  handBack
                    ? new DeletionRecordWriteError({
                        kind,
                        reason: "timeout",
                        key,
                        landing: pending,
                      })
                    : new DeletionRecordWriteError({ kind, reason: "timeout", key }),
                ),
              ),
            ),
        }),
      );
    });
  return {
    write: (record) =>
      Effect.gen(function* () {
        const body = yield* encode(record);
        const key = recordKey(record, yield* tagFor(record));
        const kept = KEPT_WHEN_LATE.has(record.kind);
        yield* call(
          record.kind,
          key,
          () => bucket.put(key, body, { httpMetadata: { contentType: "application/json" } }),
          kept ? undefined : () => void bucket.delete(key).catch(() => undefined),
          kept,
        );
        const tag = recordSubjectTag(key);
        if (tag !== null) remember(tag, key);
        return { key, kind: record.kind };
      }),
    discard: (written) =>
      call(written.kind, written.key, () => bucket.delete(written.key)).pipe(
        Effect.map(() => forget(written.key)),
      ),
    rewrite: (written, record) =>
      Effect.gen(function* () {
        const body = yield* encode(record);
        yield* call(record.kind, written.key, () =>
          bucket.put(written.key, body, { httpMetadata: { contentType: "application/json" } }),
        );
      }),
    accepted: (written) =>
      Effect.suspend(() => {
        const tag = recordSubjectTag(written.key);
        if (tag === null) return Effect.void;
        const held = remember(tag, written.key);
        if (written.key > held.accepted) held.accepted = written.key;
        const older = [...held.keys].filter((key) => key < held.accepted);
        for (const key of older) held.keys.delete(key);
        return Effect.forEach(
          older,
          (key) =>
            call(written.kind, key, async () => bucket.delete(key)).pipe(
              Effect.catch(({ kind, reason }) =>
                Effect.logWarning("deletion record left behind").pipe(
                  Effect.annotateLogs({ kind, reason }),
                ),
              ),
            ),
          { concurrency: 6, discard: true },
        );
      }),
  };
}

/** Records kept in this process: tests, and local runs, which have no bucket. */
export function memoryDeletionRecordStore(): DeletionRecordStore & {
  /** Every record held, in the order written. */
  readonly records: () => DeletionRecord[];
} {
  const objects = new Map<string, string>();
  return {
    write: (record) =>
      Effect.gen(function* () {
        const body = yield* encode(record);
        const key = recordKey(record);
        objects.set(key, body);
        return { key, kind: record.kind };
      }),
    discard: (written) => Effect.sync(() => void objects.delete(written.key)),
    rewrite: (written, record) =>
      encode(record).pipe(Effect.map((body) => void objects.set(written.key, body))),
    records: () => [...objects.values()].map((body) => JSON.parse(body) as DeletionRecord),
  };
}

/** A deployed Worker with no bucket bound: every write fails, so no erasure is accepted unrecorded. */
export function missingDeletionRecordStore(): DeletionRecordStore {
  return {
    write: (record) =>
      Effect.fail(new DeletionRecordWriteError({ kind: record.kind, reason: "no_bucket" })),
    discard: (written) =>
      Effect.fail(
        new DeletionRecordWriteError({ kind: written.kind, reason: "no_bucket", key: written.key }),
      ),
    rewrite: (written) =>
      Effect.fail(
        new DeletionRecordWriteError({ kind: written.kind, reason: "no_bucket", key: written.key }),
      ),
  };
}

/** How a record's write ended: written, the store failed, or the encoder refused a value. */
export type DeletionRecordWriteResult = "ok" | "failed" | "refused";

/** Where a product's store reports each write: its span name and its counter. */
export interface DeletionRecordTelemetry {
  /** `<namespace>.deletion_record.write`. */
  readonly spanName: string;
  readonly count: (kind: DeletionRecordKind, result: DeletionRecordWriteResult) => void;
}

type FailureAnnotations = {
  readonly kind: DeletionRecordKind;
  readonly tag: string;
  readonly key?: string;
};

function failureAnnotations(
  kind: DeletionRecordKind,
  error: DeletionRecordWriteError | DeletionRecordRefused,
): FailureAnnotations {
  const checkable = TAGGED_KINDS.has(kind) && KEPT_WHEN_LATE.has(kind);
  return error._tag === "DeletionRecordWriteError" && error.key !== undefined && !checkable
    ? { kind, tag: error._tag, key: error.key }
    : { kind, tag: error._tag };
}

/**
 * `store` with each write traced and counted, and a failed one logged as
 * `deletion record write failed` with its kind, the error's tag and, when the
 * store failed, the record's key: never an id, so neither the log line nor the
 * counter names a person. The key is left out for a kind whose tag someone who
 * knows the ids could work out and whose stray record no operator deletes.
 */
export const instrumentDeletionRecords = (
  store: DeletionRecordStore,
  telemetry: DeletionRecordTelemetry,
): DeletionRecordStore => ({
  write: (record) =>
    store.write(record).pipe(
      Effect.tap(() => Effect.sync(() => telemetry.count(record.kind, "ok"))),
      Effect.tapError((error) =>
        Effect.logError("deletion record write failed").pipe(
          Effect.annotateLogs(failureAnnotations(record.kind, error)),
          Effect.andThen(
            Effect.sync(() =>
              telemetry.count(
                record.kind,
                error._tag === "DeletionRecordRefused" ? "refused" : "failed",
              ),
            ),
          ),
        ),
      ),
      Effect.withSpan(telemetry.spanName, { attributes: { kind: record.kind } }),
    ),
  discard: store.discard,
  rewrite: store.rewrite,
  accepted: (written) => supersede(store, written),
});

/** Tells `store` the request behind `written` is accepted, if it takes older records away. */
export const supersede = (store: DeletionRecordStore, written: Written): Effect.Effect<void> =>
  store.accepted === undefined ? Effect.void : store.accepted(written);

/**
 * Settles a record once its request has returned: writes its outcome over it,
 * or, given none, deletes it, for a call that did nothing. A store that fails
 * is tried once more. Best effort: the request has already run, so a failure
 * is logged with the kind, the reason and the record's key, never an id, and
 * changes nothing else.
 */
export const settleDeletionRecord = (
  store: DeletionRecordStore,
  written: Written,
  settled: DeletionRecord | null,
): Effect.Effect<void> =>
  Effect.suspend(() =>
    settled === null ? store.discard(written) : store.rewrite(written, settled),
  ).pipe(
    Effect.retry({ times: 1, while: (error) => error._tag === "DeletionRecordWriteError" }),
    Effect.catch((error) =>
      Effect.logError("deletion record settle failed").pipe(
        Effect.annotateLogs({
          kind: written.kind,
          reason: error._tag === "DeletionRecordWriteError" ? error.reason : "refused",
          key: written.key,
        }),
      ),
    ),
  );

export type WriteDeletionRecord<I> = (
  input: I,
) => Effect.Effect<void, DeletionRecordWriteError | DeletionRecordRefused>;

/**
 * Runs `perform`, which calls `write` once its request has passed every check
 * that can refuse it and before the write that carries it out. When the
 * database refused the request — `accepted` says its result is no acceptance,
 * or `refused` says its failure is a refusal — the record it wrote is
 * discarded. Any other failure (a database error, a defect, an interruption)
 * leaves the record: the write may have landed, and a deletion the database
 * took must stay on record. A discard that fails is logged and changes nothing
 * else. Once the request is accepted, the store is told, so that it can take
 * the older records of the same subject away (`accepted`): before the answer,
 * or as `later` runs it.
 */
export function withDeletionRecord<I, A, E, R>(
  store: DeletionRecordStore,
  options: {
    readonly build: (input: I) => DeletionRecord;
    readonly perform: (write: WriteDeletionRecord<I>) => Effect.Effect<A, E, R>;
    readonly accepted: (result: A) => boolean;
    readonly refused: (error: E) => boolean;
    readonly later?: (work: Effect.Effect<void>) => Effect.Effect<void>;
  },
): Effect.Effect<A, E, R> {
  return Effect.suspend(() => {
    let written: Written | undefined;
    const landing: { readonly written: Written; readonly put: Promise<unknown> }[] = [];
    const write: WriteDeletionRecord<I> = (input) =>
      store.write(options.build(input)).pipe(
        Effect.tap((done) =>
          Effect.sync(() => {
            written = done;
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (
              error._tag === "DeletionRecordWriteError" &&
              error.landing !== undefined &&
              error.key !== undefined
            ) {
              landing.push({ written: { key: error.key, kind: error.kind }, put: error.landing });
            }
          }),
        ),
        Effect.asVoid,
      );
    const discardLanding = Effect.sync(() => {
      for (const late of landing) {
        void late.put.then(
          () =>
            Effect.runPromise(store.discard(late.written).pipe(Effect.catch(() => Effect.void))),
          () => undefined,
        );
      }
    });
    const discard = Effect.suspend(() => {
      const held = written;
      if (held === undefined) return Effect.void;
      return store
        .discard(held)
        .pipe(
          Effect.catch((error) =>
            Effect.logError("deletion record discard failed").pipe(
              Effect.annotateLogs({ kind: error.kind, reason: error.reason, key: held.key }),
            ),
          ),
        );
    });
    const isRefusal = (exit: Exit.Exit<A, E>): boolean => {
      if (Exit.isSuccess(exit)) return !options.accepted(exit.value);
      const error = Cause.findErrorOption(exit.cause);
      return Option.isSome(error) && options.refused(error.value);
    };
    const settle = (exit: Exit.Exit<A, E>): Effect.Effect<void> => {
      if (isRefusal(exit)) return discard.pipe(Effect.andThen(discardLanding));
      if (Exit.isFailure(exit) || written === undefined) return Effect.void;
      const work = supersede(store, written);
      return options.later === undefined ? work : options.later(work);
    };
    return options.perform(write).pipe(Effect.onExit(settle));
  });
}

/**
 * A withdrawal's record write that never blocks it: a failure is logged and
 * counted by the instrumented store, and the withdrawal goes ahead. A
 * withdrawal works only inside its window, so refusing it while the bucket is
 * down could cost the person what they are trying to keep.
 */
export const neverBlocking =
  <I>(write: WriteDeletionRecord<I>): ((input: I) => Effect.Effect<void>) =>
  (input) =>
    write(input).pipe(
      Effect.retry({ times: 1, while: (error) => error._tag === "DeletionRecordWriteError" }),
      Effect.catch(() => Effect.void),
    );
